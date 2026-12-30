// The words in drawings, as shapes. Loaded on demand.
import type { SVGShape, Unwritten } from './svg.ts';
import type { Pen, Hand } from './words.ts';
import type { Xml } from './xml.ts';

type Point = [x: number, y: number];
/** Words of one style. `x`, `y`: where they start anew; else they go on from those before. */
interface Words extends Hand {
	readonly text: string;
	readonly x?: number | undefined;
	readonly y?: number | undefined;
	readonly dx: number;
	readonly dy: number;
	readonly size: number;
	readonly anchor: string;
	/** What they are written along: X is how far, and Y how far below it. */
	readonly path?: readonly Point[] | undefined;
	readonly name: string;
	readonly style: Record<string, string>;
}

/** The outlines of each, where they belong in the drawing. */
function outlineWords(all: readonly Words[], pen: Pen): Point[][][] {
	const wide = all.map((w) => pen.wide(w.text, w) * w.size);
	let x = 0, y = 0;
	return all.map((words, i) => {
		const { size, path, text } = words;
		if (!i || words.x !== undefined || words.y !== undefined) {
			(x = words.x ?? x), (y = words.y ?? y);
			// All that goes on from here is placed as one.
			let sum = 0;
			for (let k = i; k < all.length && (k === i || (all[k]!.x === undefined && all[k]!.y === undefined)); k++) sum += wide[k]! + all[k]!.dx;
			x -= words.anchor === 'middle' ? sum / 2 : words.anchor === 'end' ? sum : 0;
		}
		(x += words.dx), (y += words.dy);
		const from = x, down = y;
		x += wide[i]!;
		if (!path) return pen.draw(text, words).map((loop) => loop.map(([a, b]) => [from + a * size, down + b * size]));
		// Letter by letter, each turned as the path runs at its middle; those past its ends are left out.
		const letters = [...text];
		return letters.flatMap((letter, k) => {
			const half = (pen.wide(letter, words) * size) / 2;
			let far = from + pen.wide(letters.slice(0, k).join(''), words) * size + half;
			if (far < 0) return [];
			for (let s = 1; s < path.length; s++) {
				const [p, q] = [path[s - 1]!, path[s]!], long = Math.hypot(q[0] - p[0], q[1] - p[1]);
				if (long && far <= long) { const [c, d] = [(q[0] - p[0]) / long, (q[1] - p[1]) / long]; return pen.draw(letter, words).map((loop) => loop.map(([a, b]): Point => { const [u, v] = [far + a * size - half, down + b * size]; return [p[0] + c * u - d * v, p[1] + d * u + c * v]; })); }
				far -= long;
			}
			return [];
		});
	});
}

/** @internal The shapes of a text: its words, with those in the elements within it, in order. */
export function writeText({ x: top, style: from, styled, long, shape, path: pathOf }: Unwritten, pen: Pen): SVGShape[] {
	const all: Words[] = [];
	let blank = true;
	const read = (x: Xml, up: Readonly<Record<string, string>>, starts: Record<string, string | undefined>, path?: readonly Point[]): void => {
		const style = x === top ? up : styled(x, up);
		if (!style) return;
		const own = { ...starts }, a = x.attrs, size = long(style['font-size'], 16) || 16, em = (value: string | undefined): number => long(value?.replace(/([\d.]+)em$/, (_, n: string) => `${+n * size}`)), many = (key: string): number[] => (own[key]?.match(/[^\s,]+/g) ?? []).map(em);
		for (const key of ['x', 'y', 'dx', 'dy']) if (a[key] !== undefined) own[key] = a[key];
		if (x.tag === 'textPath') {
			if (!(path = pathOf(a['href'] ?? ''))) return;
			const whole = path.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - path![i - 1]![0], p[1] - path![i - 1]![1]) : 0), 0);
			(own['x'] = `${long(a['startOffset'], 0, whole)}`), (own['y'] = '0'), (blank = true);
		}
		const say = (text: string): void => {
			let words = text.replace(/\s+/g, ' ');
			if (blank) words = words.trimStart();
			if (!words) return;
			blank = words.endsWith(' ');
			const [xs, ys, dx, dy] = ['x', 'y', 'dx', 'dy'].map(many) as [number[], number[], number[], number[]], each = xs.length > 1 || ys.length > 1 || dx.length > 1 || dy.length > 1 ? [...words] : [words];
			for (const key in own) delete own[key];
			each.forEach((text, i) => all.push({
				text, name: a['id'] ?? top.attrs['id'] ?? text.trim(), style, size, path, gap: em(style['letter-spacing']) / size, anchor: style['text-anchor'] ?? 'start', line: style['dominant-baseline'] ?? '',
				x: xs[i], y: ys[i], dx: dx[i] ?? 0, dy: dy[i] ?? 0, font: [`${style['font-style'] ?? ''} ${style['font-weight'] ?? ''}`.trim(), style['font-family'] || 'serif'],
			}));
		};
		let at = 0;
		for (const kid of x.children) { say(x.text.slice(at, kid.after)), (at = kid.after); if (/^(tspan|a|textPath)$/.test(kid.tag)) read(kid, style, own, path), Object.keys(own).forEach((key) => delete own[key]); }
		say(x.text.slice(at));
	};
	read(top, from, {});
	const loops = outlineWords(all, pen);
	return all.flatMap(({ name, style }, i) => (loops[i]!.length ? (shape(name, loops[i]!, style) ?? []) : []));
}
