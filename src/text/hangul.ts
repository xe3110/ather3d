// Korean letters that have no character for the block they make, as in texts from before 1933: a font has a form of each for
// the start, the middle and the end of a block.
import type { Script } from './shape.ts';
import { each, kinds, release, syllables } from './syllables.ts';

const FIRST = '\\u1100-\\u115F\\uA960-\\uA97C', MIDDLE = '\\u1160-\\u11A7\\uD7B0-\\uD7C6', LAST = '\\u11A8-\\u11FF\\uD7CB-\\uD7FB';

/** For `shaperOf()`: old Hangul. Korean as it is written today needs none of this. */
export const hangul: Script = {
	names: { Hang: ['hang'] },
	// Blocks that get an old last letter fall apart again. The dots that tell a block's tone go before it, unless they are made
	// to stand over it, and get a dotted circle if there is none. What comes after isn't part of it (U+200C).
	prepare: (text, font) => text.normalize('NFC').replace(new RegExp(`[\uAC00-\uD7A3](?=[${LAST}])`, 'g'), (block) => ((block.charCodeAt(0) - 0xac00) % 28 ? block : block.normalize('NFD')))
		.replace(new RegExp(`([\uAC00-\uD7A3]|[${FIRST}][${MIDDLE}][${LAST}]?)?([\u302E\u302F])`, 'g'), (_, block: string | undefined, tone: string) => {
			block ??= font.index('\u25CC') ? '\u25CC' : '';
			return font.glyph(tone).advance ? `${tone + block}\u200C` : block + tone;
		}),
	wideMarks: true,
	steps: [
		syllables(kinds({ L: FIRST, V: MIDDLE, T: LAST }), /LVT?/y),
		({ glyphs }) => glyphs.forEach((g) => (g.may = 'calt')),
		each((s) => s.forEach((g, i) => (g.may = ['ljmo', 'vjmo', 'tjmo'][i]!))), release,
		'ccmp locl ?ljmo ?vjmo ?tjmo rlig ?calt clig liga rclt',
	],
};
