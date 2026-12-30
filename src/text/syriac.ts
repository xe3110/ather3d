// Syriac letters: joined like Arabic ones, but for an Alaph after a letter that doesn't join it.
import { FORMS, joinLetters } from './joining.ts';
import type { Glyph, Run, Script } from './shape.ts';

const alaph = ({ glyphs }: Run): void => {
	const all = glyphs.filter((g) => !/\p{M}/u.test(String.fromCodePoint(g.code)));
	all.forEach((g, i) => {
		const last = all[i - 1], before = last?.may, after = all[i + 1]?.may;
		if (g.code === 0x710 && before) g.may = g.may === 'fina' ? (after ? 'med2' : 'fina') : after ? 'isol' : [0x715, 0x716, 0x72a, 0x72f].includes(last.code) ? 'fin3' : 'fin2';
	});
};

/** Draws the bar of an abbreviation over all of the word after it: its ends and its middle stay, what is between is repeated. */
const bar = (glyphs: Glyph[]): Glyph[] => {
	for (let from = 0; (from = glyphs.findIndex((g, i) => i >= from && g.code === 0x70f)) >= 0; ) {
		let end = from, width = 0;
		while (glyphs[end]?.code === 0x70f) end++;
		for (let i = end; i < glyphs.length && /[\p{L}\p{M}\p{N}]/u.test(String.fromCodePoint(glyphs[i]!.code)); i++) width += glyphs[i]!.advance;
		const parts = glyphs.slice(from, end), sizes = [0, 0];
		parts.forEach((g, i) => (sizes[i % 2]! += g.advance));
		const left = width - sizes[0]!, times = Math.max(1, Math.ceil(left / sizes[1]!)), over = times > 1 ? (times * sizes[1]! - left) / (times - 1) / (parts.length >> 1) : 0;
		let x = times > 1 ? 0 : left / 2;
		const drawn = parts.flatMap((g, i) => Array.from({ length: i % 2 ? times : 1 }, (_, n) => ({ ...g, x: (x -= g.advance - (n && over)), advance: 0 })));
		glyphs.splice(from, parts.length, ...drawn);
		from += drawn.length;
	}
	return glyphs;
};

/** For `shaperOf()`: Syriac, Assyrian and Suret. */
export const syriac: Script = {
	names: { Syrc: ['syrc'] },
	joiners: 1,
	steps: [joinLetters(/[\u0710\u0715-\u0719\u071E\u0728\u072A\u072C\u072F\u074D\u0867\u0869\u086A]/, /[\u0861\u0866]/), alaph, ...FORMS.slice(0, 4), '?fin2', '?fin3', '?medi', '?med2', ...FORMS.slice(5)],
	finish: bar,
};
