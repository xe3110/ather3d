// Khmer: a letter under another is that letter after a sign of its own, and one of them, R, goes to the left of all.
// After HarfBuzz's shaper and Microsoft's OpenType specification for this script.
import type { Script } from './shape.ts';
import { circles, each, kinds, release, STANDS, syllables } from './syllables.ts';

// C: a letter, R: the letter R, H: the sign that puts the next one under; o, X, Y: signs beside, above and after;
// p, b, a, P: vowel signs before, below, above and after; j: joiners, G: what can stand in for a letter.
const kindOf = kinds({ R: '\\u179A', C: '\\u1780-\\u17B3', H: '\\u17D2', o: '\\u17C9\\u17CA\\u17CC', X: '\\u17C6\\u17CB\\u17CD-\\u17D1', Y: '\\u17C7\\u17C8\\u17D3\\u17DD', p: '\\u17C1-\\u17C3', b: '\\u17BB-\\u17BD', a: '\\u17B7-\\u17BA\\u17BE', P: '\\u17B6\\u17BF\\u17C0\\u17C4\\u17C5', j: '\\u200C\\u200D', G: `${STANDS}\\u17D9\\u17E0-\\u17E9` }, '-');
const LETTER = '[CR](?:j?o)?', SIGNS = '(?:j*X)*', REST = `o?(?:H${LETTER})*(?:H|${SIGNS}p?${SIGNS}b?${SIGNS}(?:j?a)?${SIGNS}P?${SIGNS}(?:H[CR])?Y*)`;

const reorder = each((s) => {
	s.forEach((g, i) => (g.may = i ? 'blwf abvf pstf' : ''));
	for (let i = 1, under = 0; i < s.length; i++) {
		const g = s[i]!;
		if (g.is === 'H' && under <= 2 && i + 1 < s.length) {
			under++;
			if (s[i + 1]!.is !== 'R') continue;
			for (const x of s.slice(i, i + 2)) x.may += ' pref';
			for (const x of s.slice(i + 2)) x.may += ' cfar';
			s.unshift(...s.splice(i, 2));
			under = 2;
		} else if (g.is === 'p') s.unshift(...s.splice(i, 1));
	}
});

/** For `shaperOf()`: Khmer. */
export const khmer: Script = {
	names: { Khmr: ['khmr'] },
	// Vowel signs on two sides: the left one, and what is left of them.
	prepare: (text) => text.normalize('NFC').replace(/[\u17BE-\u17C0\u17C4\u17C5]/g, '\u17C1$&'),
	joiners: 2,
	wideMarks: true,
	steps: [syllables(kindOf, new RegExp(`(?:${LETTER}|G)${REST}|(\\b\\B)|(${REST})`, 'y')), circles('G'), reorder, 'locl ccmp ?pref ?blwf ?abvf ?pstf ?cfar', release, 'pres abvs blws psts & calt clig rclt rlig'],
};
