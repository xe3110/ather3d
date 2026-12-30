// Triangles for a flat shape with holes and points inside it, as even as they can be, however many holes there are.
type Point = readonly [number, number];

/**
 * @internal Triangles (turning left) that fill what `loops` go round, an even number of times being outside. `points` that
 * no loop uses are inside, and only make the triangles smaller.
 */
export function fillLoops(points: readonly Point[], loops: readonly (readonly number[])[]): number[] {
	const count = points.length, size = count + 3, p = points.map(([x, y]) => [x, y] as Point), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
	for (const q of p) for (let k = 0; k < 2; k++) (lo[k] = Math.min(lo[k]!, q[k]!)), (hi[k] = Math.max(hi[k]!, q[k]!));
	const wide = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!) || 1, eps = wide * wide * 1e-14;
	p.push([lo[0]! - wide * 30, lo[1]! - wide * 20], [hi[0]! + wide * 30, lo[1]! - wide * 20], [lo[0]!, hi[1]! + wide * 40]);
	/** The third corner of the triangle on the left of each edge, which has the edge's ends in its number. */
	const third = new Map<number, number>(), walls = new Map<number, number>(), key = (a: number, b: number): number => a * size + b, side = (a: number, b: number): number | undefined => third.get(a * size + b);
	const area = (a: Point, b: Point, c: Point): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
	const add = (a: number, b: number, c: number): void => void third.set(key(a, b), c).set(key(b, c), a).set(key(c, a), b);
	const wall = (a: number, b: number): number => (a < b ? key(a, b) : key(b, a));
	/** Whether `d` is in the circle through the others. */
	const inside = (a: Point, b: Point, c: Point, d: Point): boolean => {
		const ax = a[0] - d[0], ay = a[1] - d[1], bx = b[0] - d[0], by = b[1] - d[1], cx = c[0] - d[0], cy = c[1] - d[1], aa = ax * ax + ay * ay, bb = bx * bx + by * by, cc = cx * cx + cy * cy;
		return ax * (by * cc - cy * bb) - ay * (bx * cc - cx * bb) + aa * (bx * cy - by * cx) > eps * (aa + bb + cc) * 1e-2;
	};
	/** The two triangles at an edge share the other way across instead. */
	const turn = (a: number, b: number, c: number, d: number): void => { third.delete(key(a, b)), third.delete(key(b, a)), add(c, a, d), add(d, b, c); };
	/** Turns the edge across from `c`, and what that changes, until all is as even as can be. */
	const settle = (from: number, a0: number, b0: number): void => {
		const todo = [a0, b0];
		while (todo.length) {
			const b = todo.pop()!, a = todo.pop()!, d = side(b, a);
			if (d === undefined || d === from || walls.has(wall(a, b)) || side(a, b) !== from) continue;
			if (area(p[a]!, p[b]!, p[from]!) > eps && !inside(p[a]!, p[b]!, p[from]!, p[d]!)) continue;
			turn(a, b, from, d);
			todo.push(a, d, d, b);
		}
	};
	add(count, count + 1, count + 2);
	let near: [number, number] = [count, count + 1];
	/** Points at the same place are one. */
	const same = p.map((_, i) => i), put = (i: number): void => {
		const q = p[i]!;
		let [a, b] = near, c = side(a, b), steps = 0;
		for (; c !== undefined; ) {
			if (steps++ > 4 * Math.sqrt(third.size) + 50) {
				// Lost among the walls: look everywhere.
				for (const [e, z] of third) if (((a = Math.floor(e / size)), (b = e % size), (c = z), area(p[a]!, p[b]!, q) >= -eps && area(p[b]!, p[c]!, q) >= -eps && area(p[c]!, p[a]!, q) >= -eps)) break;
				break;
			}
			const x: number = a, y: number = b, z: number = c;
			if (area(p[x]!, p[y]!, q) < -eps) (a = y), (b = x);
			else if (area(p[y]!, p[z]!, q) < -eps) (a = z), (b = y);
			else if (area(p[z]!, p[x]!, q) < -eps) (a = x), (b = z);
			else break;
			c = side(a, b);
		}
		if (c === undefined) return;
		for (const k of [a, b, c]) if (Math.abs(p[k]![0] - q[0]) + Math.abs(p[k]![1] - q[1]) < wide * 1e-9) return void (same[i] = k);
		add(a, b, i), add(b, c, i), add(c, a, i);
		near = [a, i];
		settle(i, a, b), settle(i, b, c), settle(i, c, a);
		if (side(near[0], near[1]) === undefined) near = [i, [a, b, c].find((k) => side(i, k) !== undefined)!];
	};
	const used = new Set(loops.flat());
	for (const i of used) put(i);
	const build = (a: number, b: number, depth = 0): void => {
		if (a === b || depth > 40) return;
		const id = wall(a, b), mark = (): void => void walls.set(id, (walls.get(id) ?? 0) + 1);
		if (side(a, b) !== undefined) return mark();
		// The edges in the way, from the one across from `a`.
		const A = p[a]!, B = p[b]!, cross: [number, number][] = [], on = (k: number): boolean => { const c = Math.abs(area(A, B, p[k]!)); return c < eps * 100 && (p[k]![0] - A[0]) * (B[0] - A[0]) + (p[k]![1] - A[1]) * (B[1] - A[1]) > 0; };
		let first: number | undefined;
		for (const k of ring(a)) {
			const m = side(a, k);
			if (on(k)) return build(a, k, depth + 1), build(k, b, depth + 1);
			if (m !== undefined && area(A, B, p[k]!) < 0 && area(A, B, p[m]!) > 0 && area(A, p[k]!, B) > 0 && area(p[m]!, A, B) > 0) first = k;
		}
		if (first === undefined) return;
		for (let x = first, y = side(a, first)!, n = 0; n++ < size * 3; ) {
			cross.push([x, y]);
			const z = side(y, x);
			if (z === undefined || z === b) break;
			if (on(z)) return build(a, z, depth + 1), build(z, b, depth + 1);
			area(A, B, p[z]!) < 0 ? (x = z) : (y = z);
		}
		const fresh: [number, number][] = [];
		for (let tries = cross.length * cross.length + 50; cross.length && tries--; ) {
			const [x, y] = cross.shift()!, c = side(x, y), d = side(y, x);
			if (c === undefined || d === undefined || walls.has(wall(x, y))) continue;
			// Only where the two triangles make a shape without a dent.
			if (area(p[c]!, p[x]!, p[d]!) <= eps || area(p[d]!, p[y]!, p[c]!) <= eps) { cross.push([x, y]); continue; }
			turn(x, y, c, d);
			const s = area(A, B, p[c]!), t = area(A, B, p[d]!);
			if (c !== a && c !== b && d !== a && d !== b && s * t < 0) cross.push(s < 0 ? [c, d] : [d, c]);
			else fresh.push([c, d]);
		}
		if (side(a, b) !== undefined) mark();
		for (const [c, d] of fresh) if (wall(c, d) !== id) { const e = side(c, d), f = side(d, c); if (e !== undefined && f !== undefined && !walls.has(wall(c, d)) && inside(p[c]!, p[d]!, p[e]!, p[f]!)) turn(c, d, e, f); }
	};
	/** The corners around `a`. */
	const ring = (a: number): number[] => {
		const start = spoke(a), out: number[] = [];
		for (let k = start; k !== undefined && out.length < size; ) { out.push(k); const next: number | undefined = side(a, k); if (next === start) break; k = next; }
		return out;
	};
	const spokes = new Map<number, number>(), spoke = (a: number): number | undefined => {
		const k = spokes.get(a);
		if (k !== undefined && side(a, k) !== undefined) return k;
		for (const e of third.keys()) spokes.set(Math.floor(e / size), e % size);
		return spokes.get(a);
	};
	for (const loop of loops) loop.forEach((a, i) => build(same[a]!, same[loop[(i + 1) % loop.length]!]!));
	for (let i = 0; i < count; i++) if (!used.has(i)) put(i);
	// From outside, each wall that is passed an odd number of times leads in or out.
	const out: number[] = [], seen = new Set<number>(), todo: [number, number, boolean][] = [[count, count + 1, false]];
	while (todo.length) {
		const [a, b, filled] = todo.pop()!, c = side(a, b);
		if (c === undefined || seen.has(key(a, b))) continue;
		if (filled && a < count && b < count && c < count) out.push(a, b, c);
		for (const [x, y] of [[a, b], [b, c], [c, a]] as const) seen.add(key(x, y)), todo.push([y, x, (walls.get(wall(x, y)) ?? 0) % 2 ? !filled : filled]);
	}
	return out;
}
