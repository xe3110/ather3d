// What scripts share whose letters take one of four forms, by whether those beside them join on to them.
import type { Glyph, Run } from './shape.ts';

/** @internal Finds each letter's form: `right` joins only what is before it, `left` what is after, `alone` neither. */
export const joinLetters = (right: RegExp, alone: RegExp, both = /[\p{L}\u200D]/u, left?: RegExp) => ({ glyphs }: Run): void => {
	let last: Glyph | undefined, on = false;
	for (const g of glyphs) {
		const c = String.fromCodePoint(g.code);
		if (/[\p{M}\u070F\u{1E94B}]/u.test(c)) continue;
		const back = right.test(c), other = !back && !alone.test(c) && both.test(c), joins = on && (back || (other && !left?.test(c)));
		if (joins && last) last.may = last.may === 'fina' ? 'medi' : 'init';
		g.may = joins ? 'fina' : back || other ? 'isol' : '';
		(last = g), (on = other);
	}
};
/** @internal What is done with the forms. */
export const FORMS = ['stch', 'ccmp locl', '?isol', '?fina', '?medi', '?init', 'rlig', 'rclt calt', 'liga clig mset'];
