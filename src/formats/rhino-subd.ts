// Rhino's SubDs: the cage they are made from, and the smooth shape in it. Loaded on demand.
import type { GeometryData } from '../core/index.ts';
import type { makeFaces } from './faces.ts';
import { smoothFaces, subdivide } from './subdivide.ts';

/** What of the file's reader this takes. */
export interface SubDSource { u8(): number; i32(): number; doubles(n: number): number[]; chunk(): { readonly at: number; readonly end: number }; go(to: number): void; skip(n: number): void }

/** @internal The SubD whose data starts at `from`; `late`: of version 7 or after. */
export function subdOf(from: number, { u8, i32, doubles, chunk, go, skip }: SubDSource, late: boolean, times: number, make: typeof makeFaces): GeometryData | undefined {
	go(from);
	if (!u8()) return undefined;
	go(chunk().at + 8);
	if (i32() < 1) return undefined;
	skip(12 + 48);
	// The first level is the cage; those after it are worked out here.
	go(chunk().at + 8 + 5 + 48);
	const parts = Array.from({ length: 4 }, i32) as [number, number, number, number], u16 = (): number => u8() + u8() * 256, list = (): [id: number, turned: number][] => Array.from({ length: u16() }, () => [i32(), u8() & 1]);
	/** Goes past what later versions added, and gives the numbers of 8 bytes in it. */
	const more = (): number[] => {
		const found: number[] = [];
		for (let n = u8(); n !== 255 && (late || n); n = u8()) if (n === 254) chunk(); else if (n === 8) found.push(...doubles(1)); else skip(n);
		return found;
	}, base = (): number => { const id = i32(); skip(6); if (late) more(); else for (let i = 0; i < 2; i++) skip(u8() ? 24 : 0); return id; };
	const places = new Map<number, number>(), points: number[] = [], spikes = new Map<number, number>(), edges = new Map<number, [number, number]>(), creases: [number, number, number, number][] = [], leans: [number, number, number][] = [], sizes: number[] = [], corners: number[] = [];
	for (let i = parts[0]; i < parts[1]; i++) {
		const id = base(), tag = u8(), at = places.size;
		places.set(id, at), points.push(...doubles(3));
		if (tag === 3) spikes.set(at, Infinity);
		skip(4);
		if (u8()) skip(i32() * 101);
		list(), list(), more();
	}
	for (let i = parts[1]; i < parts[2]; i++) {
		const id = base(), tag = u8();
		skip(2);
		const [near, far, sharp] = doubles(3) as [number, number, number], ends = list().map(([p]) => places.get(p) ?? 0) as [number, number];
		list();
		// How sharp it is at the other end; files before version 8 don't tell, and count as not sharp.
		const [other] = more();
		edges.set(id, ends);
		// Those that run into a crease divide nearer to it, or farther.
		if (tag !== 2 && near) leans.push([...ends, near]);
		if (tag !== 2 && far) leans.push([ends[1], ends[0], far]);
		if (tag === 2 || (other !== undefined && sharp + other > 0)) creases.push([...ends, ...(tag === 2 ? ([Infinity, Infinity] as const) : ([sharp, other!] as const))]);
	}
	for (let i = parts[2]; i < parts[3]; i++) {
		base(), skip(8 + 2);
		const round = list();
		for (const [id, turned] of round) corners.push(edges.get(id)?.[turned] ?? 0);
		sizes.push(round.length), more();
	}
	const cage = { points, corners }, smooth = subdivide({ count: places.size, sizes, corners, creases, spikes, leans }, times);
	return make(smoothFaces(smooth, cage, sizes))[0]?.geometry;
}
