// Myanmar (Burmese, Shan, Mon, Karen): some signs go to the left of their letter, and a letter that ends the syllable
// before can sit on top. After HarfBuzz's shaper and Microsoft's OpenType specification for this script.
import type { Script } from './shape.ts';
import { circles, each, kinds, release, STANDS, syllables, type Letter } from './syllables.ts';

// C: a letter, R: one that can go on top, H: the sign that stacks, a: the one that takes the vowel away; Y, r, W, h, L:
// letters that join; p, u, b, P: vowel signs before, above, below and after; A, D, T, S: signs and tones; v: picks a form.
const kindOf = kinds({
	R: '\\u1004\\u101B\\u105A', H: '\\u1039', a: '\\u103A', Y: '\\u103B\\u105E\\u105F', r: '\\u103C', W: '\\u103D\\u1082', h: '\\u103E', L: '\\u1060',
	p: '\\u1031\\u1084', A: '\\u1032\\u1036', D: '\\u1037\\uAA7C\\uAA7D', S: '\\u1038\\u1087-\\u108D\\u108F\\u109A-\\u109C', T: '\\u1063\\u1064\\u1069-\\u106D\\uAA7B',
	u: '\\u102D\\u102E\\u1033-\\u1035\\u1071-\\u1074\\u1085\\u1086\\u109D\\uA9E5', b: '\\u102F\\u1030\\u1058\\u1059', P: '\\u102B\\u102C\\u1056\\u1057\\u1062\\u1067\\u1068\\u1083',
	v: '\\uFE00-\\uFE0F', J: '\\u200C\\u200D', G: `${STANDS}\\u1040-\\u1049\\u104A\\u104B\\u1090-\\u1099\\uA9F0-\\uA9F9`, C: '\\u1000-\\u109F\\uA9E0-\\uA9FE\\uAA60-\\uAA7F',
}, '-');
const REST = 'v?(?:H[CR]v?)*(?:H|a*Y?a?r?(?:(?:Wh?L?|hL?|L)a?)?(?:pv?)*u*b*A*(?:Da?)?(?:Ph?L?a*u*A*(?:Da?)?)*(?:TA*D?a?)*S*J?)';

const reorder = each<Letter & { at: number }>((s) => {
	const top = s[0]!.is === 'R' && s[1]?.is === 'a' && s[2]?.is === 'H' ? 3 : 0, base = s.findIndex((g, i) => i >= top && 'CRG'.includes(g.is));
	let at = 3;
	s.forEach((g, i) => {
		if (i < top) g.at = 3;
		else if (i <= base) g.at = i < base ? 1 : 2;
		else if (g.is === 'r') g.at = 1;
		else if (g.is === 'p') g.at = 0;
		else if (g.is === 'v') g.at = s[i - 1]!.at;
		else {
			// Signs below come after what is on top, and before all after them but one.
			if (at === 3 && g.is === 'b') at = 5;
			else if (at === 5 && !'Ab'.includes(g.is)) at = 6;
			g.at = at === 5 && g.is === 'A' ? 4 : at;
		}
	});
	s.sort((a, b) => a.at - b.at);
	// Several signs to the left: the later further out, each with what picks its form.
	const left = s.filter((g) => !g.at), groups: typeof s[] = [];
	for (const g of left) g.is === 'p' || !groups.length ? groups.unshift([g]) : groups[0]!.push(g);
	s.splice(0, left.length, ...groups.flat());
});

/** For `shaperOf()`: Burmese and the other languages of Myanmar that use its letters. */
export const myanmar: Script = {
	names: { Mymr: ['mym2'] },
	joiners: 1,
	strict: true,
	wideMarks: 'given',
	steps: [syllables(kindOf, new RegExp(`(?:RaH)?[CRG]${REST}|(\\b\\B)|((?:RaH)?${REST})`, 'y')), 'locl ccmp', circles('G'), reorder, 'rphf', 'pref', 'blwf', 'pstf', release, 'pres abvs blws psts & calt clig liga rclt rlig'],
};
