// Particles that keep out of one another's way.
import type { Together } from './index.ts';

export interface BumpOptions {
	/** Share of the speed two of them meet at that they part with (default 0.5). */
	readonly bounce?: number;
	/** How far from its center each reaches, as a share of its size (default 0.5). */
	readonly radius?: number;
	/** How often in a step they are parted, and held back by walls (default 3). More for heaps with less overlap, 1 for sparks that seldom meet. */
	readonly rounds?: number;
}

/** For `together`, of either kind of particles: they bump into one another as balls do, big ones pushing small ones the more. */
export function bumpEachOther({ bounce = 0.5, radius = 0.5, rounds = 3 }: BumpOptions = {}): Together {
	return ({ count, p, v, size, up }, moved) => {
		// Each looks only at those in its own cell of a grid and in those around it. A cell lists the last one put in it, and each the one before it.
		const cell = size.subarray(0, count).reduce((most, s) => Math.max(most, s), 1e-9) * radius * 2, last = new Int32Array(1 << (33 - Math.clz32(count))).fill(-1), before = new Int32Array(count), touched = new Set<number>(), pairs: number[] = [];
		const key = (x: number, y: number, z: number): number => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (last.length - 1);
		/** How far `i` reaches into `j`, and which way it is from there. */
		const way = [0, 0, 0], meet = (i: number, j: number): number => {
			let far = 0;
			for (let k = 0; k < 3; k++) far += (way[k] = p[i * 3 + k]! - p[j * 3 + k]!) ** 2;
			far = Math.sqrt(far);
			for (let k = 0; k < 3; k++) way[k] = far ? way[k]! / far : k & 1;
			return (size[i]! + size[j]!) * radius - far;
		};
		const along = (all: Float32Array, i: number): number => all[i * 3]! * way[0]! + all[i * 3 + 1]! * way[1]! + all[i * 3 + 2]! * way[2]!;
		for (let i = 0; i < count; i++) {
			if (!size[i]) continue;
			const [x, y, z] = [0, 1, 2].map((k) => Math.floor(p[i * 3 + k]! / cell)) as [number, number, number], own = key(x, y, z);
			for (let n = 0; n < 27; n++) for (let j = last[key(x + (n % 3) - 1, y + (Math.floor(n / 3) % 3) - 1, z + Math.floor(n / 9) - 1)]!; j >= 0; j = before[j]!) if (meet(i, j) > -0.1 * cell) pairs.push(i, j);
			before[i] = last[own]!;
			last[own] = i;
		}
		// Several times, for heaps: what one push presses together, the next parts. Nothing is pushed into what is solid.
		const push = (all: Float32Array, i: number, by: number, solid: boolean): void => {
			const into = solid ? Math.min(0, along(up, i) * by) : 0;
			for (let k = 0; k < 3; k++) all[i * 3 + k]! += way[k]! * by - up[i * 3 + k]! * into;
		};
		for (let round = 0; round < rounds * 3; round++) {
			for (let n = 0; n < pairs.length; n += 2) {
				const i = pairs[n]!, j = pairs[n + 1]!, deep = meet(i, j), close = Math.min(0, along(v, i) - along(v, j)) * (1 + bounce);
				// Two that lie side by side and barely touch are left to rest.
				if (deep <= 0 || (!close && deep < 0.01 * (size[i]! + size[j]!))) continue;
				const share = size[j]! ** 3 / (size[i]! ** 3 + size[j]! ** 3);
				push(p, i, deep * share, true), push(p, j, deep * (share - 1), true);
				push(v, i, -close * share, false), push(v, j, close * (1 - share), false);
				touched.add(i).add(j);
			}
			// Now and then, the walls have their say.
			if (round % 3 === 2) touched.forEach(moved);
		}
	};
}
