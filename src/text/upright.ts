// Chinese, Japanese and Korean in lines that run down: they stand upright there, with brackets and dots of another form.
import type { Upright } from './columns.ts';
import { setLine, type Font } from './font.ts';
import { readTable } from './layout.ts';
import type { Point } from './letters.ts';

// What stands upright, after Unicode's list, with what is on it or stacked with it. Other letters lie on their side.
const STAND = '§©®±¼-¾×÷\\u1100-\\u11FF\\u1401-\\u167F\\u18B0-\\u18FF\\u2016-\\u201D\\u2020\\u2021\\u203B\\u203C\\u2047-\\u2051\\u2100-\\u2109\\u2116\\u2121\\u2122\\u2150-\\u218F\\u2312-\\u232A\\u23CF-\\u2767\\u2776-\\u2793\\u2B12-\\u2BFF\\u2E80-\\uA4CF\\uA960-\\uA97F\\uAC00-\\uFAFF\\uFE10-\\uFE62\\uFF01-\\uFF0C\\uFF0E-\\uFF1B\\uFF1F-\\uFF60\\uFFE0-\\uFFE6\\u{10980}-\\u{1099F}\\u{11580}-\\u{115FF}\\u{11A00}-\\u{11ABF}\\u{13000}-\\u{1467F}\\u{16FE0}-\\u{1B2FF}\\u{1F000}-\\u{1F7FF}\\u{1F900}-\\u{1FAFF}\\u{20000}-\\u{3FFFF}';
const PARTS = new RegExp(`([${STAND}](?:[\\p{M}\\u1160-\\u11FF\\uD7B0-\\uD7FB]|(?<=[\\u{115BF}\\u{11A34}\\u{11A47}\\u{11A99}\\u{13430}-\\u{13437}\\u{13439}-\\u{1343C}])[${STAND}])*)|.`, 'gsu');
/** Brackets and dashes: they stand only if the font has a form of them for that. */
const TURN = /[\u2018-\u201D\u2329\u232A\u3008-\u3011\u3014-\u301F\u3030\u30A0\u30FC\uFE59-\uFE5E\uFF08\uFF09\uFF1A\uFF1B\uFF3B\uFF3D\uFF3F\uFF5B-\uFF60\uFFE3]/;

/** Those that have a character of their own for columns, from U+FE10 and, after the first nine, from U+FE33 on. */
const ALSO = '，、。：；！？〖〗＿ （）｛｝〔〕【】《》〈〉「」『』  ［］';
/** The forms a font has for columns, those of its feature `vert`. */
const uprightOf = (font: Font): ((glyph: number) => number) => {
	const v = font.table('GSUB'), all = new Set<number>();
	if (!v) return (glyph) => glyph;
	const { u16, u32, list, covered } = readTable(v), features = u16(6), lookups = u16(8);
	for (let i = 0, o = features + 2; i < u16(features); i++, o += 6) if (u32(o) === 0x76657274) for (const n of list(features + u16(o + 4) + 2)) all.add(lookups + u16(lookups + 2 + n * 2));
	return (glyph) => {
		for (const l of all) for (const s of list(l + 4)) {
			const far = u16(l) === 7, o = l + s + (far ? u32(l + s + 4) : 0), at = (far ? u16(l + s + 2) : u16(l)) === 1 ? covered(o + u16(o + 2), glyph) : undefined;
			if (at !== undefined) return u16(o) === 1 ? (glyph + u16(o + 4)) & 0xffff : u16(o + 6 + at * 2);
		}
		return glyph;
	};
};

/** For `createColumnGeometry()`: Chinese, Japanese, Korean and all else that stands upright in lines that run down. */
export const upright: Upright = (font, options) => {
	const form = uprightOf(font), em = font.table('head')!.getUint16(18), { steps } = options;
	const heights = font.style ? undefined : font.table('vmtx'), tall = heights && font.table('vhea')!.getUint16(34);
	return {
		parts: PARTS,
		place(part) {
			const also = ALSO.indexOf(part), other = also < 0 ? 0 : font.index(String.fromCharCode((also < 9 ? 0xfe10 : 0xfe2a) + also));
			let turned = false, at = 0, top = 0.88, long = 1;
			const set = setLine(font, part, options).map((g) => {
				const to = form(g.glyph), glyph = to === g.glyph && other ? other : to;
				if (glyph === g.glyph) return g;
				turned = true;
				return { ...g, ...font.glyph(glyph, steps), glyph };
			});
			if (!set.length || (!turned && TURN.test(part))) return undefined;
			if (heights) {
				const { glyph, outlines } = set[0]!;
				long = heights.getUint16(Math.min(glyph, tall! - 1) * 4) / em;
				// How far below the top of its place the ink starts.
				if (outlines.length) top = heights.getInt16(glyph < tall! ? glyph * 4 + 2 : (tall! + glyph) * 2) / em + Math.max(...outlines.flat().map((p) => p[1]));
			}
			const half = set.reduce((sum, g) => sum + g.advance, 0) / 2;
			return { long, letters: set.map(({ x, y, advance, outlines }) => {
				const left = at - half + x;
				at += advance;
				return outlines.map((o) => o.map(([a, b]): Point => [left + a, b + y - top]));
			}) };
		},
	};
};
