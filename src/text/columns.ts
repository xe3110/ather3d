// Lines that run down a page, as those of Mongolian do in books.
import type { GeometryData } from '../core/index.ts';
import { setLine, type Font, type TextGeometryOptions } from './font.ts';
import { solidLetters, type Point } from './letters.ts';

/** What stands upright in a line that runs down: finds it, and gives its outlines from the line's middle and how far down the next goes, in ems. */
export type Upright = (font: Font, options: TextGeometryOptions) => { readonly parts: RegExp; place(part: string): { letters: Point[][][]; long: number } | undefined };

export interface ColumnGeometryOptions extends Omit<TextGeometryOptions, 'align'> {
	readonly align?: 'top' | 'center' | 'bottom';
	/** Where the next line goes (default: to the right in Mongolian, Phags-pa, Soyombo, Sogdian and Old Uyghur, or else to the left). */
	readonly next?: 'left' | 'right';
	/** Lets Chinese, Japanese and Korean stand upright: `upright`. Without it, all letters lie on their side. */
	readonly upright?: Upright;
}

/**
 * `createTextGeometry()` with lines from top to bottom: `createColumnGeometry(font, text, { shape: shaperOf(font, [joinedScripts]) })`
 * for Mongolian, `{ upright }` for Chinese, Japanese and Korean, or both.
 */
export function createColumnGeometry(font: Font, text: string, { align, next, upright, ...options }: ColumnGeometryOptions = {}): GeometryData {
	const { size = 1, steps: _s, kern: _k, shape: _h, ...rest } = options, scale = size * 0.8, middle = (font.ascent + font.descent) / 2, stand = upright?.(font, options);
	// Sogdian and Old Uyghur run from right to left, so it takes a turn the other way to get their start up.
	const way = /[\u{10F00}-\u{10FAF}]/u.test(text) ? -1 : 1, right = next ? next === 'right' : way < 0 || /[\u1800-\u18AF\uA840-\uA87F\u{11A50}-\u{11AAF}]/u.test(text);
	const columns = text.split('\n').map((line) => {
		const letters: Point[][][] = [];
		let down = 0, lying = '';
		const lay = (): void => {
			const set = setLine(font, lying, options), long = set.reduce((sum, g) => sum + g.advance, 0);
			let at = way > 0 ? down : down + long;
			for (const { x, y, advance, outlines } of set) {
				letters.push(outlines.map((o) => o.map(([a, b]): Point => [(b + y - middle) * way, -at - (a + x) * way])));
				at += advance * way;
			}
			down += long;
			lying = '';
		};
		for (const [part, stands] of stand ? line.matchAll(stand.parts) : [[line]]) {
			const set = stands && stand!.place(stands);
			if (!set) {
				lying += part;
				continue;
			}
			lay();
			letters.push(...set.letters.map((outlines) => outlines.map((o) => o.map(([a, b]): Point => [a, b - down]))));
			down += set.long;
		}
		lay();
		return { letters, down };
	});
	const longest = Math.max(...columns.map(({ down }) => down));
	return solidLetters(columns.flatMap(({ letters, down }, i) => {
		const x = (i - (columns.length - 1) / 2) * (right ? size : -size), y = longest / 2 - (align === 'top' ? 0 : align === 'bottom' ? longest - down : (longest - down) / 2);
		return letters.map((outlines) => outlines.map((o) => o.map(([a, b]): Point => [x + a * scale, (y + b) * scale])));
	}), rest);
}
