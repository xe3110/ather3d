// What Microsoft's Universal Shaping Engine does for scripts without one of their own, those of others.ts,
// joined.ts, sinhala.ts and tibetan.ts. After HarfBuzz's shaper.
import type { Run, Script } from './shape.ts';
import { circles, each, move, release, syllables, type Letter } from './syllables.ts';

// B: a letter, H: the sign that joins the next one, S: one below, N: a sign that belongs to its letter, F: an R that goes
// on top; p, a, b, P: vowel signs before, above, below and after; A, D, T: other signs above, below and after.
const REST = 'N*n*(?:(?:HB|S)N*n*)*(?:p*a*b*P*)H?A*D*T*';
/** Enough for most. */
const SYLLABLE = new RegExp(`[BG]${REST}|(\\b\\B)|(${REST})`, 'y');

const note = ({ glyphs }: Run): void => glyphs.forEach((g) => (g.changed = false));
/** What the feature before has made is of another kind. */
const becomes = (is: string, feature?: string) => each((s) => {
	const made = s.find((g) => g.changed && (!feature || g.may.includes(feature)));
	if (made) made.is = is;
});
const halant = (g: Letter): boolean => 'HI'.includes(g.is) && !(g.made & 1);
const reorder = each((s) => {
	if (s[0]!.is === 'F' && s.length > 1) {
		// To the end of the letters, before the signs.
		const after = s.findIndex((g, i) => i > 0 && ('pabPLADTltmrfghuvw'.includes(g.is) || halant(g)));
		move(s, 0, after < 0 ? s.length - 1 : after - 1);
	}
	for (let i = 0, to = 0; i < s.length; i++) {
		if (halant(s[i]!)) to = i + 1;
		else if ('pL'.includes(s[i]!.is) && !s[i]!.part && to < i) move(s, i, to);
	}
});

/** @internal A script by what its letters are. `prepare` gets them in parts, and `form` finds their forms, in scripts and fonts that have such. */
export const universal = (names: Script['names'], kindOf: (code: number) => string, prepare = (text: string): string => text, syllable = SYLLABLE, form: (run: Run) => void = () => {}): Script => ({
	names,
	prepare: (text) => prepare(text.normalize('NFD')).replace(/\P{M}\p{M}/gu, (pair) => pair.normalize('NFC')),
	joiners: 1,
	strict: true,
	wideMarks: 'given',
	steps: [
		syllables((code, next) => (code === 0x200d || (code === 0x200c && /\p{M}/u.test(String.fromCodePoint(next))) ? '_' : kindOf(code)), syllable),
		form,
		each((s) => s.forEach((g, i) => { if (i < (s[0]!.is === 'F' ? 1 : 3)) g.may += ' rphf'; })),
		'locl ccmp nukt akhn', note, '?rphf', becomes('F', 'rphf'), note, 'pref', becomes('p'),
		'rkrf abvf blwf half pstf vatu cjct', circles('G'), reorder, release, '?isol ?init ?medi ?fina', 'abvs blws haln pres psts & calt clig liga rclt rlig',
	],
});
