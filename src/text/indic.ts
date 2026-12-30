// The scripts of India that descend from Brahmi. A syllable is written around its last full consonant: vowel signs go to
// its left, above, below or right wherever they are spoken, consonants before it lose half of themselves, and an R before
// all ends up on top. After HarfBuzz's shaper and Microsoft's OpenType specification for these scripts.
import type { Script } from './shape.ts';
import { circles, each, move, syllables, type Letter as Any } from './syllables.ts';

/** Where a letter goes in its syllable. */
const enum At {
	Start,
	Reph,
	PreMatra,
	PreBase,
	Base,
	AfterMain,
	Above,
	BeforeSub,
	Below,
	AfterSub,
	BeforePost,
	Post,
	AfterPost,
	Sign,
	End,
}

/** Of each script, by its place in Unicode: where vowel signs stand that aren't to the left (those there: by their last two digits), but for some; and where the R on top goes. */
const SCRIPTS: readonly (readonly [left: string, others: At, but: Readonly<Record<string, At>>, reph: At])[] = [
	['3f 4e', At.AfterSub, {}, At.BeforePost],
	['3f 47 48', At.AfterPost, { '41 42 43 44 62 63': At.AfterSub }, At.AfterSub],
	['3f', At.AfterPost, {}, At.BeforeSub],
	['3f', At.AfterPost, { '45 47 48': At.AfterSub }, At.BeforePost],
	['47', At.AfterPost, { '3f 55 56': At.AfterMain, '41 42 43 44 62 63': At.AfterSub }, At.AfterMain],
	['46 47 48', At.AfterPost, { '40': At.AfterSub }, At.AfterPost],
	['', At.BeforeSub, { '43 44': At.AfterSub }, At.AfterPost],
	['', At.BeforeSub, { '43 44 55 56': At.AfterSub }, At.AfterPost],
	['46 47 48', At.AfterPost, { '3b 3c': At.AfterSub }, At.AfterMain],
];
const [TAMIL, TELUGU, KANNADA, MALAYALAM] = [5, 6, 7, 8];
const scriptOf = (code: number): number => (code - 0x900) >> 7;

// What each of a script's 128 characters is: C a consonant, R the letter R, V a vowel, M a vowel sign, H the sign that
// takes a vowel away, N a dot below, S a sign above or after, A an accent, P what can stand in for a consonant, Y another
// letter, T a consonant sign, F an R on top. J and j are the joiners, D the dotted circle.
const KINDS = `SSSS${'V'.repeat(17)}${'C'.repeat(27)}RCCCCCCCCCMMNY${'M'.repeat(15)}HMMPAAAAMMMCCCCCCCCVVMMXXPPPPPPPPPP${'X'.repeat(16)}`;
const ODD: Readonly<Record<string, string>> = { '972-977 a8fe d5f': 'V', '978-97f 9ce 9f1 a72 a73 af9 b71 c58-c5a cde d3a d54-d56 d7a-d7f': 'C', '9f0': 'R', '9fe a70 a71 c04 cf3': 'S', 'a75': 'T', 'a51 d3b d3c': 'M', 'd4e': 'F', 'afb afd-aff b55': 'N', 'a8e0-a8f1 a8ff afa afc': 'A', 'a8f2-a8f7': 'Y', '980 9fc c80 d04': 'P', '950 ad0 b83 bd0 c84 d4f d58-d5e': 'X' };
const kindOf = (code: number): string => {
	if (code === 0x200d) return 'J';
	if (code === 0x200c) return 'j';
	if (code === 0x25cc) return 'D';
	if (code >= 0x1cd0 && code < 0x1d00) return 'A';
	for (const [codes, kind] of Object.entries(ODD)) for (const part of codes.split(' ')) {
		const [a, b = a] = part.split('-').map((h) => parseInt(h, 16)) as [number, number?];
		if (code >= a && code <= b) return kind;
	}
	if (code < 0x900 || code >= 0xd80) return /[\d\xA0\xD7\u2010-\u2014\u25FB-\u25FE]/.test(String.fromCodePoint(code)) ? 'P' : 'X';
	return KINDS[code & 127]!;
};
const placeOf = (code: number, kind: string): At => {
	if ('CRVPDT'.includes(kind)) return At.Base;
	if (code === 0xb01) return At.BeforeSub;
	if ('SA'.includes(kind)) return At.Sign;
	if (kind !== 'M') return At.End;
	const [left, others, but] = SCRIPTS[scriptOf(code)]!, own = (code & 127).toString(16);
	return left.includes(own) ? At.PreMatra : Object.entries(but).find(([codes]) => codes.includes(own))?.[1] ?? others;
};

const LETTER = '[CR]J?N{0,2}', HALANT = '[Jj]?H(?:JN?)?', REST = `(?:${HALANT}${LETTER})*T?(?:Hj|${HALANT}|(?:[Jj]*MN?H?)*)(?:[Jj]?SS?j?)?A*`;
const SYLLABLE = new RegExp(`(?:(?:RH|F)?VN{0,2}(?:J(?![HMSA])|${REST})|(?:F?P|(?:RH|F)?D)N{0,2}${REST}|F?${LETTER}${REST})|(YN?(?:[Jj]?SS?j?)?A*)|((?:RH|F)?N{0,2}${REST})`, 'y');

interface Letter extends Any {
	at: At;
}
const isLetter = (g: Letter): boolean => !(g.made & 1) && 'CRTVPDF'.includes(g.is) && g.is !== 'F';
const joiner = (g: Letter | undefined): boolean => !!g && !(g.made & 1) && 'Jj'.includes(g.is);
const halant = (g: Letter | undefined): boolean => !!g && !(g.made & 1) && g.is === 'H';

const place = ({ glyphs }: { glyphs: unknown }): void => (glyphs as Letter[]).forEach((g) => (g.at = placeOf(g.code, g.is)));

/** Before the forms: puts each letter where the script's rules have it, and says which forms it may take. */
const reorder = each<Letter>((s, run) => {
	const script = scriptOf(s.find((g) => g.code >= 0x900 && g.code < 0xd80)?.code ?? 0x900), old = !run.tag.endsWith('2'), virama = run.index(0x94d + script * 128);
	// Consonants whose form the font has below or after others can't be the last full one.
	for (const g of s) if (g.at === At.Base && 'CR'.includes(g.is)) {
		const does = (feature: string): boolean => run.would(feature, [virama, g.id]) || run.would(feature, [g.id, virama]);
		g.at = does('blwf') || does('vatu') ? At.Below : does('pstf') || does('pref') ? At.Post : At.Base;
	}
	if (script === KANNADA && /^RHJ/.test(s.map((g) => g.is).join(''))) move(s, 1, 2);
	const end = s.length;
	let base = end, limit = 0, reph = false;
	if (run.would('rphf') && end >= 3 && (script === TELUGU ? s[2]!.is === 'J' : script !== MALAYALAM && !joiner(s[2]))) {
		const ids = s.slice(0, 3).map((g) => g.id);
		if (run.would('rphf', ids.slice(0, 2)) || (script === TELUGU && run.would('rphf', ids))) (limit = 2), (reph = true);
	} else if (script === MALAYALAM && s[0]!.is === 'F') (limit = 1), (reph = true);
	if (reph) {
		while (limit < end && joiner(s[limit])) limit++;
		base = 0;
	}
	for (let i = end - 1, below = false; i >= limit; i--) {
		const g = s[i]!;
		if (isLetter(g)) {
			base = i;
			if (g.at !== At.Below && (g.at !== At.Post || below)) break;
			below ||= g.at === At.Below;
		} else if (i && g.is === 'J' && s[i - 1]!.is === 'H') break;
	}
	if (reph && !base && limit <= 2) reph = false;
	s.forEach((g, i) => { if (i < base) g.at = Math.min(At.PreBase, g.at); });
	if (base < end) s[base]!.at = At.Base;
	if (reph) s[0]!.at = At.Reph;
	if (old) {
		// Older fonts want the first sign after the full consonant behind the last one.
		const i = s.findIndex((g, k) => k > base && g.is === 'H');
		if (i > 0) {
			const j = s.findLastIndex((g, k) => k > i && (isLetter(g) || (script === KANNADA && g.is === 'H')));
			if (j > i && s[j]!.is !== 'H') move(s, i, j);
		}
	}
	// Signs go with what is before them.
	let last: At = At.Start;
	s.forEach((g, i) => {
		if ('JjNTH'.includes(g.is)) {
			g.at = last;
			if (g.is === 'H' && last === At.PreMatra) g.at = s.slice(0, i).findLast((b) => b.at !== At.PreMatra)?.at ?? last;
		} else if (g.at !== At.Sign) last = g.at;
	});
	// Later consonants take along what is between them and the one before.
	for (let i = base + 1, from = base; i < end; i++) {
		if (isLetter(s[i]!)) for (const g of s.slice(from + 1, i)) if (g.at < At.Sign) g.at = s[i]!.at;
		if (isLetter(s[i]!) || s[i]!.is === 'M') from = i;
	}
	s.sort((a, b) => a.at - b.at);
	const first = s.findIndex((g) => g.at === At.PreMatra), final = s.findLastIndex((g) => g.at === At.PreMatra);
	if (first < final) {
		// Several signs to the left: the later further out, each with what is on it.
		const groups: Letter[][] = [];
		for (const g of s.slice(first, final + 1)) g.is === 'M' || !groups.length ? groups.push([g]) : groups.at(-1)!.push(g);
		s.splice(first, final + 1 - first, ...groups.reverse().flat());
	}
	base = s.findIndex((g) => g.at === At.Base);
	if (base < 0) base = end;
	const both = !old && script !== TELUGU && script !== KANNADA;
	s.forEach((g, i) => (g.may = g.at === At.Reph ? 'rphf' : i < base ? (both ? 'half blwf' : 'half') : i > base ? 'blwf abvf pstf' : ''));
	if (old && !script) for (let i = 0; i + 1 < base; i++) if (s[i]!.is === 'R' && s[i + 1]!.is === 'H' && (i + 2 === base || s[i + 2]!.is !== 'J')) (s[i]!.may += ' blwf'), (s[i + 1]!.may += ' blwf');
	if (run.would('pref')) for (let i = base + 1; i + 1 < end; i++) if (run.would('pref', [s[i]!.id, s[i + 1]!.id])) {
		(s[i]!.may += ' pref'), (s[i + 1]!.may += ' pref');
		break;
	}
	// A non-joiner keeps the consonant before it whole.
	s.forEach((g, i) => { if (i && g.is === 'j') for (let j = i - 1; j >= 0; j--) { s[j]!.may = s[j]!.may.replace('half', ''); if (isLetter(s[j]!)) break; } });
});

/** After them: moves what is left of the full consonant next to it, and the R to its place on top. */
const settle = each<Letter>((s, run, before) => {
	const script = scriptOf(s.find((g) => g.code >= 0x900 && g.code < 0xd80)?.code ?? 0x900), virama = run.index(0x94d + script * 128), end = s.length, narrow = script === MALAYALAM || script === TAMIL;
	for (const g of s) if (g.id === virama && g.made === 3) (g.is = 'H'), (g.made = 0);
	const formed = (g: Letter): boolean => g.made === 1;
	let pref = run.would('pref'), base = s.findIndex((g) => g.at >= At.Base);
	if (base < 0) base = end;
	else {
		if (pref) {
			const i = s.findIndex((g, k) => k > base && g.may.includes('pref'));
			if (i > 0 && !formed(s[i]!)) {
				base = i;
				while (base < end && halant(s[base])) base++;
				if (base < end) s[base]!.at = At.Base;
				pref = false;
			}
		}
		if (script === MALAYALAM) for (let i = base + 1; i < end; i++) {
			while (joiner(s[i])) i++;
			if (!halant(s[i])) break;
			i++;
			while (joiner(s[i])) i++;
			if (i < end && isLetter(s[i]!) && s[i]!.at === At.Below) (base = i), (s[i]!.at = At.Base);
		}
		if (base < end && base && s[base]!.at > At.Base) base--;
	}
	if (base === end && base && s[base - 1]!.is === 'J') base--;
	if (base < end) while (base && !(s[base]!.made & 1) && 'NH'.includes(s[base]!.is)) base--;

	// Vowel signs on the left: just after a sign that ends a half letter.
	if (end > 1 && base) {
		let to = base === end ? base - 2 : base - 1;
		if (!narrow) for (;;) {
			while (to > 0 && !(!(s[to]!.made & 1) && 'MH'.includes(s[to]!.is))) to--;
			if (to < 0 || !halant(s[to]) || s[to]!.at === At.PreMatra) to = 0;
			else if (s[to + 1]?.is === 'J' && to > 0) {
				to--;
				continue;
			}
			break;
		}
		if (to > 0 && s[to]!.at !== At.PreMatra) for (let i = to; i > 0; i--) if (s[i - 1]!.at === At.PreMatra) {
			if (i - 1 < base && base <= to) base--;
			move(s, i - 1, to);
			to--;
		}
	}
	if (end > 1 && s[0]!.at === At.Reph && (s[0]!.is === 'F') !== formed(s[0]!)) {
		const place = SCRIPTS[script]![3], after = s.findIndex((g, k) => k > 0 && k < base && halant(g));
		let to: number;
		if (after > 0) to = after + +(after + 1 < base && joiner(s[after + 1]));
		else if (place === At.AfterMain && base < end) for (to = base; to + 1 < end && s[to + 1]!.at <= At.AfterMain; ) to++;
		else if (place === At.AfterSub && base < end) for (to = base; to + 1 < end && ![At.Post, At.AfterPost, At.Sign].includes(s[to + 1]!.at); ) to++;
		else {
			for (to = end - 1; to > 0 && s[to]!.at === At.Sign; ) to--;
			if (halant(s[to]) && s.slice(base + 1, to).some((g) => g.is === 'M')) to--;
		}
		move(s, 0, to);
		if (base && base <= to) base--;
	}
	if (pref) {
		const i = s.findIndex((g, k) => k > base && g.may.includes('pref'));
		if (i > 0 && formed(s[i]!)) {
			let to = base;
			if (!narrow) while (to > 0 && !(!(s[to - 1]!.made & 1) && 'MH'.includes(s[to - 1]!.is))) to--;
			if (to > 0 && halant(s[to - 1]) && to < end && joiner(s[to])) to++;
			move(s, i, to);
		}
	}
	// At the start of a word, the sign on the left has a form of its own.
	if (s[0]!.at === At.PreMatra && !(before && /[\p{L}\p{M}\p{Cf}]/u.test(String.fromCodePoint(before.code)))) s[0]!.may += ' init';
});

/** Letters with a sign that makes them look like others: a dotted circle tells them apart. */
const ALIKE = /\u0905(?=[\u093A\u093B\u093E\u0945\u0946\u0949-\u094C\u094F\u0956\u0957])|\u0906(?=[\u093A\u0945-\u0948])|\u0909(?=\u0941)|\u090F(?=[\u0945-\u0947])|\u0930\u094D(?=\u0907)|\u0985(?=\u09BE)|\u098B(?=\u09C3)|\u098C(?=\u09E2)|\u0A05(?=[\u0A3E\u0A48\u0A4C])|\u0A72(?=[\u0A3F\u0A40\u0A47])|\u0A73(?=[\u0A41\u0A42\u0A4B])|\u0A85(?=[\u0ABE\u0AC5\u0AC7-\u0AC9\u0ACB\u0ACC])|\u0AC5(?=\u0ABE)|\u0B05(?=\u0B3E)|[\u0B0F\u0B13](?=\u0B57)|\u0B85(?=\u0BC2)|\u0C12(?=[\u0C4C\u0C55])|[\u0C3F\u0C46\u0C4A](?=\u0C55)|[\u0C89\u0C8B](?=\u0CBE)|\u0C92(?=\u0CCC)|[\u0D07\u0D09](?=\u0D57)|\u0D0E(?=\u0D46)|\u0D12(?=[\u0D3E\u0D57])/g;

/** For `shaperOf()`: Devanagari (Hindi, Marathi, Nepali, Sanskrit), Bengali, Gurmukhi, Gujarati, Oriya, Tamil, Telugu, Kannada and Malayalam. */
export const indic: Script = {
	names: { Deva: ['dev2', 'deva'], Beng: ['bng2', 'beng'], Guru: ['gur2', 'guru'], Gujr: ['gjr2', 'gujr'], Orya: ['ory2', 'orya'], Taml: ['tml2', 'taml'], Telu: ['tel2', 'telu'], Knda: ['knd2', 'knda'], Mlym: ['mlm2', 'mlym'] },
	// Vowel signs on two sides, in their parts; some letters stay whole.
	prepare: (text) => text.replace(ALIKE, '$&\u25CC').normalize('NFD').replace(/\u0930\u093C|\u09A1\u09BC|\u09A2\u09BC|\u09AF\u09BC|\u0B92\u0BD7/g, (pair) => ({ '\u0930': '\u0931', '\u09A1': '\u09DC', '\u09A2': '\u09DD', '\u09AF': '\u09DF', '\u0B92': '\u0B94' })[pair[0]!]!),
	joiners: 2,
	strict: true,
	wideMarks: true,
	steps: [syllables(kindOf, SYLLABLE), 'locl ccmp', circles('D'), place, reorder, 'nukt', 'akhn', '?rphf', 'rkrf', '?pref', '?blwf', '?abvf', '?half', '?pstf', 'vatu', 'cjct', settle, '?init pres abvs blws psts haln & calt clig rclt rlig'],
};
