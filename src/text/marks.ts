// Marks for fonts that don't say where theirs go: each is put over or under its letter by the shape of both.
import type { Font } from './font.ts';
import type { Glyph, Script } from './shape.ts';

// One mark of each kind there is, in the order Unicode sorts them.
const KINDS = [...'\u0327\u1DCE\u031B\u302A\u0323\u059A\u302E\u{1D16D}\u05AE\u0301\u0315\u035C\u0360\u0345'];
const enum Kind { None, AttachedBelow, AttachedAbove, AttachedAboveRight, BelowLeft, Below, BelowRight, Left, Right, AboveLeft, Above, AboveRight, DoubleBelow, DoubleAbove }

/** Where a mark goes: Unicode sorts marks by that, so how it sorts beside those above tells. */
const kindOf = (code: number): Kind => {
	const c = String.fromCodePoint(code), swaps = (a: string, b: string): boolean => (a + b).normalize('NFD') !== a + b;
	if (/[\u0E31\u0E34-\u0E37\u0E47-\u0E4E\u05C1]/.test(c)) return Kind.AboveRight;
	if (/[\u05B9\u05BA\u05C2]/.test(c)) return Kind.AboveLeft;
	if (/[\u05B0-\u05BB\u05BD\u064D\u0650\u0EB8\u0EB9\u0EBC]/.test(c)) return Kind.Below;
	if (/[\u0E38-\u0E3A]/.test(c)) return Kind.BelowRight;
	if (/[\u0EB1-\u0EBB\u0ECC\u0ECD]/.test(c)) return Kind.Above;
	// Those of single scripts come before all the others.
	// Signs that take a vowel away, and Tibetan ones, are drawn in their place.
	return swaps('\u05B0', c) || /[\u0F00-\u0FFF]/.test(c) ? Kind.None : swaps(KINDS[0]!, c) ? (c === '\u05BC' ? Kind.Right : Kind.Above) : swaps(KINDS.at(-1)!, c) ? KINDS.filter((k) => !swaps(k, c)).length : Kind.None;
};

const rules = (font: Font) => {
	if (font.table('GPOS')) return undefined;
	const em = font.table('head')!.getUint16(18), gap = em / 16, known = new Map<number, number[] | undefined>();
	/** The left, bottom, right and top of a glyph. */
	const box = ({ id }: Glyph): number[] | undefined => {
		if (!known.has(id)) {
			const points = font.glyph(id, 8).outlines.flat(), edge = (k: 0 | 1, most: 1 | -1): number => most * em * points.reduce((a, p) => Math.max(a, most * p[k]!), -Infinity);
			known.set(id, points.length ? [edge(0, -1), edge(1, -1), edge(0, 1), edge(1, 1)] : undefined);
		}
		return known.get(id);
	};
	return {
		finish(glyphs: Glyph[], rtl: boolean) {
			let base: Glyph | undefined, left = 0, width = 0, low = 0, high = 0, kind = Kind.None, part = -1;
			for (const g of glyphs) {
				if (!/\p{M}/u.test(String.fromCodePoint(g.code))) {
					(base = g), (part = -1);
					continue;
				}
				const next = kindOf(g.code), under = base && box(base), own = box(g);
				if (!base || !next || !under || !own) continue;
				// On joined letters, each part has its share of the width.
				const parts = base.kind === 2 ? base.parts : 1, at = base.joined && g.joined === base.joined && g.part ? Math.min(parts, g.part) - 1 : parts - 1;
				if (at !== part || next !== kind) (low = under[1]! + base.y), (high = under[3]! + base.y);
				(part = at), (kind = next), (width = base.advance / parts), (left = base.x + (rtl ? parts - 1 - at : at) * width);
				const [l, b, r, t] = own as [number, number, number, number], size = r - l;
				g.x = left - l - (rtl ? 0 : base.advance) + (kind >= Kind.DoubleBelow ? (rtl ? 0 : width) - size / 2 : kind === Kind.BelowLeft || kind === Kind.AboveLeft ? 0 : kind === Kind.AttachedAboveRight || kind === Kind.BelowRight || kind === Kind.AboveRight ? width - size : (width - size) / 2);
				g.y = g.advance = 0;
				if (kind === Kind.AttachedBelow || (kind >= Kind.BelowLeft && kind <= Kind.BelowRight) || kind === Kind.DoubleBelow) {
					// Those below never go up, those above not far down.
					if (kind !== Kind.AttachedBelow) low -= gap;
					g.y = Math.min(0, low - t);
					low = g.y + b;
				} else if (kind !== Kind.Left && kind !== Kind.Right) {
					if (kind > Kind.AttachedAboveRight) high += gap;
					g.y = high - b;
					if (g.y < 0) g.y /= 2;
					high = g.y + t;
				}
			}
		},
	};
};

/** For `shaperOf()`: puts vowel marks and accents where they belong in fonts without a `GPOS` table. */
export const placeMarks: Script = { names: {}, steps: [], rules };
