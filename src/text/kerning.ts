// How much closer some pairs of letters stand, from a font's `GPOS` table, or its older `kern`.
import type { Font } from './font.ts';
import { bits, oldKerning, readTable } from './layout.ts';

type Pair = (left: number, right: number) => number | undefined;

/** For `createTextGeometry()`'s `kern`: the font's own spacing of pairs of letters, such as "AV". */
export function kerningOf(font: Font): (left: number, right: number) => number {
	const em = font.table('head')!.getUint16(18), pos = font.table('GPOS'), lookups: Pair[][] = [];
	if (pos) {
		const { u16, i16, u32, list, range, covered, kind } = readTable(pos);
		const pairs = (o: number): Pair => {
			const [format, cover, first, second] = [0, 2, 4, 6].map((k) => u16(o + k)) as [number, number, number, number];
			// Values hold only the fields their format names; the third is how far on the next letter starts.
			const size = 2 * bits(first), step = size + 2 * bits(second), value = (at: number, base: number): number => {
				const more = first & 64 ? u16(at + 2 * bits(first & 63)) : 0;
				return (first & 4 ? i16(at + 2 * bits(first & 3)) : 0) + (more && font.style ? Math.round(font.style.nudge(pos, base + more)) : 0);
			};
			if (format === 1) return (left, right) => {
				const n = covered(o + cover, left), set = n === undefined ? 0 : o + u16(o + 10 + n * 2), at = set && range(set, right, 2 + step, 0);
				return at ? value(at + 2, set) : undefined;
			};
			return (left, right) => (covered(o + cover, left) === undefined ? undefined : value(o + 16 + (kind(o + u16(o + 8), left) * u16(o + 14) + kind(o + u16(o + 10), right)) * step, o));
		};
		const features = u16(6), all = u16(8), used = new Set<number>();
		for (let i = 0; i < u16(features); i++) if (u32(features + 2 + i * 6) === 0x6b65726e) for (const n of list(features + u16(features + 6 + i * 6) + 2)) used.add(n);
		for (const n of [...used].sort((a, b) => a - b)) {
			const o = all + u16(all + 2 + n * 2), type = u16(o);
			lookups.push(list(o + 4).map((s) => (type === 9 ? [u16(o + s + 2), o + s + u32(o + s + 4)] : [type, o + s])).filter(([t]) => t === 2).map(([, at]) => pairs(at!)));
		}
	}
	const old = lookups.length ? undefined : oldKerning(font);
	if (old) lookups.push([old]);
	// In each lookup, the first table that knows the pair has the say.
	return (left, right) => lookups.reduce((sum, tables) => {
		for (const t of tables) {
			const v = t(left, right);
			if (v !== undefined) return sum + v;
		}
		return sum;
	}, 0) / em;
}
