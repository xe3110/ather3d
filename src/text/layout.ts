// What reading a font's `GSUB`, `GPOS` and `GDEF` tables takes.
import type { Font } from './font.ts';

export interface TableReader {
	u16(o: number): number;
	i16(o: number): number;
	u32(o: number): number;
	/** The numbers after a count at `o`. */
	list(o: number): number[];
	/** In a sorted list of `size`-byte ranges after a count at `o`, each up to the number `last` bytes on: where the one that holds `glyph` is. */
	range(o: number, glyph: number, size: number, last: number): number | undefined;
	/** The place of `glyph` in the coverage table at `o`. */
	covered(o: number, glyph: number): number | undefined;
	/** The class that the table at `o` gives `glyph`. */
	kind(o: number, glyph: number): number;
}

export const readTable = (v: DataView): TableReader => {
	const u16 = (o: number): number => v.getUint16(o);
	const range: TableReader['range'] = (o, glyph, size, last) => {
		for (let a = 0, b = u16(o) - 1; a <= b; ) {
			const m = (a + b) >> 1, at = o + 2 + m * size;
			if (glyph < u16(at)) b = m - 1;
			else if (glyph > u16(at + last)) a = m + 1;
			else return at;
		}
		return undefined;
	};
	return {
		u16,
		i16: (o) => v.getInt16(o),
		u32: (o) => v.getUint32(o),
		list: (o) => Array.from({ length: u16(o) }, (_, i) => u16(o + 2 + i * 2)),
		range,
		covered(o, glyph) {
			const one = u16(o) === 1, at = range(o + 2, glyph, one ? 2 : 6, one ? 0 : 2);
			return at === undefined ? undefined : one ? (at - o - 4) / 2 : u16(at + 4) + glyph - u16(at);
		},
		kind(o, glyph) {
			if (u16(o) === 1) return glyph >= u16(o + 2) && glyph < u16(o + 2) + u16(o + 4) ? u16(o + 6 + (glyph - u16(o + 2)) * 2) : 0;
			const at = range(o + 2, glyph, 6, 2);
			return at === undefined ? 0 : u16(at + 4);
		},
	};
};

/** How many bits of `n` are set. */
export const bits = (n: number): number => (n ? (n & 1) + bits(n >> 1) : 0);

/** The pairs of the older `kern` table, in the font's units. */
export const oldKerning = (font: Font): ((left: number, right: number) => number | undefined) | undefined => {
	const old = font.table('kern');
	if (!old) return undefined;
	// Microsoft's header or Apple's, then tables of sorted pairs.
	const apple = old.getUint16(0), known = new Map<number, number>();
	for (let i = 0, o = apple ? 8 : 4; i < (apple ? old.getUint32(4) : old.getUint16(2)); i++) {
		const flags = old.getUint16(o + 4), pairs = o + (apple ? 8 : 6);
		if (apple ? !(flags & 0xe0ff) : flags >> 8 === 0 && (flags & 7) === 1)
			for (let n = 0, at = pairs + 8; n < old.getUint16(pairs) && at + 6 <= old.byteLength; n++, at += 6) known.set(old.getUint32(at), (known.get(old.getUint32(at)) ?? 0) + old.getInt16(at + 4));
		o += apple ? old.getUint32(o) : old.getUint16(o + 2);
	}
	return (left, right) => known.get(left * 65536 + right);
};
