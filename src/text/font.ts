// Letters as shapes, from a font file: parseFont() reads TrueType outlines and createTextGeometry() makes them flat or
// solid. No canvas and no browser, and sharp at any distance.
import type { GeometryData } from '../core/index.ts';
import type { Style } from './vary.ts';
import { solidLetters, type Point, type SolidOptions } from './letters.ts';

type Dot = [x: number, y: number, on: number];

/** A font's letters. Lengths are in shares of its em, its nominal size. */
export interface Font {
	readonly ascent: number;
	/** Below the baseline, so negative. */
	readonly descent: number;
	/** What the style it was read at changes, in a variable font. */
	readonly style?: Style | undefined;
	/** A table of the file, by its four letters: `'GPOS'`. */
	table(tag: string): DataView | undefined;
	/** The number of a character's glyph (0: it has none). */
	index(char: string): number;
	/** The outlines of a character, or of a glyph by its number, curves cut into `steps`, and how far on the next one starts. */
	glyph(char: string | number, steps?: number): { readonly advance: number; readonly outlines: readonly (readonly Point[])[] };
}

/** TrueType outlines: the tables `glyf` and `loca`. */
const readGlyf: OutlineReader = ({ table, style }) => {
	const [head, places, v] = ['head', 'loca', 'glyf'].map((tag) => table(tag)) as [DataView, DataView, DataView];
	if (!v || !places) throw new Error('ather3d: this font has PostScript outlines: parseFont(file, readCFF)');
	const long = head.getUint16(50), u16 = (o: number): number => v.getUint16(o), i16 = (o: number): number => v.getInt16(o);
	const place = (index: number): number => (long ? places.getUint32(index * 4) : places.getUint16(index * 2) * 2);
	const contours = (index: number, deep = 0): Dot[][] => {
		const from = place(index);
		if (from === place(index + 1) || deep > 8) return [];
		let o = from;
		const n = i16(o), out: Dot[][] = [];
		o += 10;
		if (n < 0) {
			// Made of other glyphs, each moved, scaled or slanted.
			const parts: { part: number; m: number[] }[] = [], xs: number[] = [], ys: number[] = [];
			for (let flags = 32; flags & 32; ) {
				flags = u16(o);
				const part = u16(o + 2), words = flags & 1;
				const [dx, dy] = !(flags & 2) ? [0, 0] : words ? [i16(o + 4), i16(o + 6)] : [v.getInt8(o + 4), v.getInt8(o + 5)];
				o += words ? 8 : 6;
				const m = [1, 0, 0, 1], f = (k: number): number => i16(o + k * 2) / 16384;
				if (flags & 8) (m[0] = m[3] = f(0)), (o += 2);
				else if (flags & 64) (m[0] = f(0)), (m[3] = f(1)), (o += 4);
				else if (flags & 128) m.forEach((_, k) => (m[k] = f(k))), (o += 8);
				parts.push({ part, m }), xs.push(dx!), ys.push(dy!);
			}
			style?.move(index, xs, ys);
			return parts.flatMap(({ part, m }, i) => contours(part, deep + 1).map((c) => c.map(([x, y, on]): Dot => [x * m[0]! + y * m[2]! + xs[i]!, x * m[1]! + y * m[3]! + ys[i]!, on])));
		}
		const ends = Array.from({ length: n }, (_, i) => u16(o + i * 2)), count = (ends[n - 1] ?? -1) + 1;
		o += n * 2;
		o += 2 + u16(o);
		const flags: number[] = [];
		while (flags.length < count) {
			const f = v.getUint8(o++);
			for (let r = f & 8 ? v.getUint8(o++) : 0; r >= 0; r--) flags.push(f);
		}
		const axis = (short: number, same: number): number[] => {
			let at = 0;
			return flags.map((f) => {
				if (f & short) at += f & same ? v.getUint8(o++) : -v.getUint8(o++);
				else if (!(f & same)) (at += i16(o)), (o += 2);
				return at;
			});
		};
		const xs = axis(2, 16), ys = axis(4, 32);
		style?.move(index, xs, ys, ends);
		ends.forEach((end, i) => out.push(Array.from({ length: end + 1 - (i ? ends[i - 1]! + 1 : 0) }, (_, k) => { const p = (i ? ends[i - 1]! + 1 : 0) + k; return [xs[p]!, ys[p]!, flags[p]! & 1]; })));
		return out;
	};
	/** A contour's quadratic curves as short lines. Between two control points, the curve passes halfway. */
	const flatten = (dots: Dot[], steps: number): Point[] => {
		const out: Point[] = [], mid = (a: Dot, b: Dot): Dot => (b[2] ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1]);
		dots.forEach((b, i) => {
			const before = dots[(i || dots.length) - 1]!, after = dots[(i + 1) % dots.length]!;
			if (b[2]) return void out.push([b[0], b[1]]);
			const a = mid(b, before), c = mid(b, after);
			// A corner on the outline adds itself.
			for (let s = before[2] ? 1 : 0; s < steps; s++) {
				const t = s / steps, at = (k: 0 | 1): number => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * b[k] + t * t * c[k];
				out.push([at(0), at(1)]);
			}
		});
		return out;
	};
	const hmtx = table('hmtx')!, wide = table('hhea')!.getUint16(34);
	return (glyph, steps) => {
		const all = contours(glyph), side = glyph < wide ? glyph * 4 + 2 : wide * 2 + glyph * 2;
		// Drawn with its left edge where the font's list of widths has it.
		const shift = all.length && side < hmtx.byteLength ? hmtx.getInt16(side) - i16(place(glyph) + 2) : 0;
		return all.map((c) => flatten(shift ? c.map(([x, y, on]) => [x + shift, y, on]) : c, steps));
	};
};

/** Reads a font's own kind of outlines: gives those of a glyph, in the font's units. */
export type OutlineReader = (font: Pick<Font, 'table' | 'style'>) => (glyph: number, steps: number) => Point[][];

/**
 * Reads a TrueType font (`.ttf`, or the first of a `.ttc`), or with `readCFF` one with PostScript outlines (`.otf`).
 * `.woff` and `.woff2` files go through `unpackFont()` first. A variable font is read as it is by default, or with `at` in
 * another style: `parseFont(file, undefined, atStyle({ wght: 700 }))`.
 */
export function parseFont(file: ArrayBuffer | Uint8Array, outlines: OutlineReader = readGlyf, at?: (font: Pick<Font, 'table'>) => Style): Font {
	const v = file instanceof Uint8Array ? new DataView(file.buffer, file.byteOffset, file.byteLength) : new DataView(file);
	const u16 = (o: number): number => v.getUint16(o), i16 = (o: number): number => v.getInt16(o), u32 = (o: number): number => v.getUint32(o);
	const base = u32(0) === 0x74746366 ? u32(12) : 0, tables = new Map<string, DataView>();
	if ([0x10000, 0x74727565, 0x4f54544f].includes(u32(base)))
		for (let i = 0, o = base + 12; i < u16(base + 4); i++, o += 16) tables.set(String.fromCharCode(...[0, 1, 2, 3].map((k) => v.getUint8(o + k))), new DataView(v.buffer, v.byteOffset + u32(o + 8), Math.min(u32(o + 12), v.byteLength - u32(o + 8))));
	const [head, hhea, hmtx, cmap] = ['head', 'hhea', 'hmtx', 'cmap'].map((name) => {
		const at = tables.get(name);
		if (!at) throw new Error('ather3d: parseFont() needs a .ttf or .otf font; give .woff and .woff2 to unpackFont() first');
		return at.byteOffset - v.byteOffset;
	}) as [number, number, number, number];
	const table = (tag: string): DataView | undefined => tables.get(tag), style = at?.({ table }), read = outlines({ table, style });
	const em = u16(head + 18), wide = u16(hhea + 34);
	// The character map: the one for all of Unicode, or the one for its first 65,536.
	const maps = Array.from({ length: u16(cmap + 2) }, (_, i) => cmap + u32(cmap + 8 + i * 8));
	const all = maps.find((m) => u16(m) === 12), some = maps.find((m) => u16(m) === 4);
	const indexOf = (code: number): number => {
		if (all) {
			for (let i = 0, o = all + 16; i < u32(all + 12); i++, o += 12) if (code >= u32(o) && code <= u32(o + 4)) return u32(o + 8) + code - u32(o);
		} else if (some) {
			const size = u16(some + 6);
			for (let i = 0, end = some + 14; i < size; i += 2) {
				const start = end + size + 2 + i;
				if (code > u16(end + i) || code < u16(start)) continue;
				const delta = u16(start + size), at = start + size * 2, range = u16(at);
				const g = range ? u16(at + range + (code - u16(start)) * 2) : code;
				return g && (g + delta) & 0xffff;
			}
		}
		return 0;
	};
	return {
		ascent: i16(hhea + 4) / em,
		descent: i16(hhea + 6) / em,
		style,
		table,
		index: (char) => indexOf(char.codePointAt(0)!),
		glyph(char, steps = 6) {
			const index = typeof char === 'number' ? char : indexOf(char.codePointAt(0)!);
			return { advance: (u16(hmtx + Math.min(index, wide - 1) * 4) + (style ? Math.round(style.wider(index)) : 0)) / em, outlines: read(index, steps).map((c) => c.map(([x, y]) => [x / em, y / em])) };
		},
	};
}

export interface TextGeometryOptions extends SolidOptions {
	/** Height of a line, as in `createText()` (default 1). */
	readonly size?: number;
	readonly align?: 'left' | 'center' | 'right';
	/** Lines to each curve (default 6): more for big letters, fewer for many. */
	readonly steps?: number;
	/** How much closer or farther apart two glyphs stand, in ems: `kerningOf(font)` (default 0). */
	readonly kern?: (left: number, right: number) => number;
	/** Which glyphs a line takes and where: `shaperOf(font, [arabic, indic])` (default: each character's own, one after another). It sees to kerning too. */
	readonly shape?: (line: string) => readonly { readonly glyph: number; readonly x: number; readonly y: number; readonly advance: number }[];
}

/** @internal A line's glyphs and where they go, in ems. */
export const setLine = (font: Font, line: string, { steps, kern, shape }: Pick<TextGeometryOptions, 'steps' | 'kern' | 'shape'>): { glyph: number; x: number; y: number; advance: number; outlines: readonly (readonly Point[])[] }[] => {
	if (shape) return shape(line).map((g) => ({ ...g, outlines: font.glyph(g.glyph, steps).outlines }));
	const glyphs = [...line].map((char) => font.index(char));
	return glyphs.map((glyph, i) => {
		const { advance, outlines } = font.glyph(glyph, steps);
		return { glyph, x: 0, y: 0, advance: advance + (i + 1 < glyphs.length ? kern?.(glyph, glyphs[i + 1]!) ?? 0 : 0), outlines };
	});
};

/**
 * `text` as a mesh, its middle at the origin: solid letters, from z = 0 to `depth` (default 0.2; 0: flat), with the
 * edges `bevel` gives them. Letters follow one another left to right, each as its character alone looks, unless `shape`
 * joins them, turns right-to-left words round and puts marks in place.
 */
export function createTextGeometry(font: Font, text: string, options: TextGeometryOptions = {}): GeometryData {
	const { size = 1, align = 'center', steps: _s, kern: _k, shape: _h, ...rest } = options, scale = size * 0.8;
	const lines = text.split('\n').map((line) => setLine(font, line, options));
	const widths = lines.map((line) => line.reduce((sum, g) => sum + g.advance * scale, 0)), widest = Math.max(...widths), letters: Point[][][] = [];
	lines.forEach((line, row) => {
		let x = -widest / 2 + (align === 'center' ? (widest - widths[row]!) / 2 : align === 'right' ? widest - widths[row]! : 0);
		const y = ((lines.length - 1) / 2 - row) * size - ((font.ascent + font.descent) / 2) * scale;
		for (const { x: dx, y: dy, advance, outlines } of line) {
			letters.push(outlines.map((o) => o.map(([a, b]): Point => [x + (a + dx) * scale, y + (b + dy) * scale])));
			x += advance * scale;
		}
	});
	return solidLetters(letters, rest);
}
