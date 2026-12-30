// Follows the edges of what is drawn on a canvas. Imports nothing, as parts loaded on demand use it too.
type Point = [x: number, y: number];

/** The points of a closed outline that matter: without the others, it strays less than `off` from where it was. */
const thin = (loop: readonly Point[], off: number): Point[] => {
	const keep = new Set<number>(), far = (a: number, b: number): void => {
		const [ax, ay] = loop[a % loop.length]!, [bx, by] = loop[b % loop.length]!, len = Math.hypot(bx - ax, by - ay);
		let most = off, at = 0;
		for (let i = a + 1; i < b; i++) {
			const [x, y] = loop[i % loop.length]!, d = len ? Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / len : Math.hypot(x - ax, y - ay);
			if (d > most) (most = d), (at = i);
		}
		keep.add(a);
		if (at) far(a, at), far(at, b);
	};
	far(0, loop.length);
	return loop.filter((_, i) => keep.has(i));
};

/** @internal The closed edges of what covers pixels, in pixels: straight pieces that stray less than `off` from them. */
export function outlinesOf(data: ArrayLike<number>, w: number, h: number, off: number): Point[][] {
	// How much of a pixel is covered; none outside. The outline runs between their middles, where that is a half.
	const cover = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[(y * w + x) * 4 + 3]!) - 127.5;
	/** The sides of the square whose first corner is pixel `x`, `y`: which it is, numbered by its first end, and that end's and the other's place. */
	const wide = w + 2, ends = [[0, 0], [1, 0], [1, 1], [0, 1]] as const, ids = [0, 3, wide * 2, 1], next = new Map<number, number>();
	for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
		const full = ends.map(([i, j]) => cover(x + i, y + j) > 0), id = (k: number): number => ((y + 1) * wide + x + 1) * 2 + ids[k & 3]!;
		// From each side where the ink ends, round the empty corner, to where it begins again.
		for (let k = 0; k < 4; k++) if (full[k] && !full[(k + 1) & 3]) {
			let m = k + 1;
			while (!full[(m + 1) & 3]) m++;
			next.set(id(k), id(m));
		}
	}
	const point = (id: number): Point => {
		const cell = id >> 1, x = (cell % wide) - 1, y = Math.floor(cell / wide) - 1, down = id & 1, a = cover(x, y), t = a / (a - cover(x + 1 - down, y + down));
		return [x + (down ? 0 : t) + 0.5, y + (down ? t : 0) + 0.5];
	};
	const loops: Point[][] = [];
	for (const [first] of next) {
		const loop: Point[] = [];
		for (let id: number | undefined = first; id !== undefined && next.has(id); ) {
			loop.push(point(id));
			const then: number = next.get(id)!;
			next.delete(id);
			id = then;
		}
		loops.push(thin(loop, off));
	}
	return loops;
}
