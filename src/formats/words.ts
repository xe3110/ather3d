// Words as outlines: of a font that is given, or drawn by the browser in its own, and followed; or of the computer's fonts. Loaded on demand.
import type { Font } from '../text/font.ts';
import { outlinesOf } from '../text/outline.ts';

type Point = [x: number, y: number];
/** @internal How words look. */
export interface Hand {
	/** CSS: the style and weight, and the families. */
	readonly font: readonly [before: string, families: string];
	/** How much farther apart letters are, in shares of their size. */
	readonly gap?: number;
	/** CSS: what of the words is on the line. */
	readonly line?: string;
}
/** @internal Lengths are in shares of the letters' size; Y runs down. */
export interface Pen {
	wide(text: string, hand: Hand): number;
	/** Their outlines, from where they begin on the line. */
	draw(text: string, hand: Hand): Point[][];
}
const PX = 128, kindOf = (line = ''): 'middle' | 'hanging' | 'alphabetic' => (/middle|central/.test(line) ? 'middle' : /hanging|before-edge/.test(line) ? 'hanging' : 'alphabetic');

/** @internal What of a font it takes to write. */
export interface Typeface extends Pick<Font, 'ascent' | 'descent'> { glyph(char: string): ReturnType<Font['glyph']> }

/** Writes with fonts in hand. */
function written(fontFor: (hand: Hand) => Typeface): Pen {
	const walk = (font: Typeface, text: string, gap = 0, see?: (outlines: readonly (readonly Point[])[], x: number) => void): number => { let x = 0; for (const c of text) { const { advance, outlines } = font.glyph(c); see?.(outlines, x), (x += advance + gap); } return x; };
	return {
		wide: (text, hand) => walk(fontFor(hand), text, hand.gap),
		draw(text, hand) {
			const font = fontFor(hand), { gap, line } = hand, out: Point[][] = [], kind = kindOf(line), up = kind === 'middle' ? (font.ascent + font.descent) / 2 : kind === 'hanging' ? font.ascent : 0;
			walk(font, text, gap, (outlines, x) => out.push(...outlines.map((o) => o.map(([a, b]): Point => [x + a, up - b]))));
			return out;
		},
	};
}

/** @internal */
export async function penOf(font: Font | undefined, warn: (message: string) => void): Promise<Pen> {
	if (font) return written(() => font);
	const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : typeof document === 'object' ? document.createElement('canvas') : undefined, ctx = canvas?.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null | undefined;
	if (!canvas || !ctx) {
		const fonts = (await import('./system-font.ts')).systemFonts();
		if (fonts) return written(fonts);
		warn('there are no fonts here, so the words are drawn in plain lines: give loadModel() a font for them');
		const { plainLetters } = await import('./plain-letters.ts');
		return written(() => plainLetters);
	}
	const drawn = new Map<string, Point[][]>(), style = ({ font: [before, families], gap, line }: Hand): void => {
		ctx.font = `${before} ${PX}px ${families}`;
		if ('letterSpacing' in ctx) ctx.letterSpacing = `${(gap ?? 0) * PX}px`;
		ctx.textBaseline = kindOf(line);
	};
	return {
		wide: (text, hand) => { style(hand); return ctx.measureText(text).width / PX; },
		draw(text, hand) {
			const key = text + JSON.stringify(hand), known = drawn.get(key);
			if (known) return known;
			style(hand);
			const m = ctx.measureText(text), pad = 8, left = Math.ceil(m.actualBoundingBoxLeft) + pad, up = Math.ceil(m.actualBoundingBoxAscent) + pad, w = left + Math.ceil(m.actualBoundingBoxRight) + pad, h = up + Math.ceil(m.actualBoundingBoxDescent) + pad;
			if (!text.trim() || !(w > 2 * pad)) return [];
			(canvas.width = w), (canvas.height = h);
			style(hand);
			ctx.fillText(text, left, up);
			const out = outlinesOf(ctx.getImageData(0, 0, w, h).data, w, h, 0.1).map((loop) => loop.map(([a, b]) => [(a - left) / PX, (b - up) / PX] as Point));
			drawn.set(key, out);
			return out;
		},
	};
}
