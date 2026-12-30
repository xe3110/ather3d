// What scripts written in syllables share: finding those, and changing them one at a time.
import type { Glyph, Run } from './shape.ts';

/** @internal A glyph with what kind of letter it is, by one character. */
export interface Letter extends Glyph {
	is: string;
}

/**
 * @internal Finds the syllables, and numbers them: `syllable` tells them by their letters' kinds. What its first group
 * finds isn't one (below 0), and what its second does lacks a letter (a half more). `_` counts as nothing.
 */
export const syllables = (kindOf: (code: number, next: number) => string, syllable: RegExp) => ({ glyphs }: Run): void => {
	const all = glyphs as Letter[];
	all.forEach((g, i) => (g.is = kindOf(g.code, all.slice(i + 1).find((x) => x.code !== 0x200d)?.code ?? 0)));
	const seen = all.filter((g) => g.is !== '_'), kinds = seen.map((g) => g.is).join('');
	for (let i = 0, n = 2; i < seen.length; n++) {
		syllable.lastIndex = i;
		const found = syllable.exec(kinds), size = found?.[0].length || 1;
		for (const g of seen.slice(i, i + size)) g.syllable = found?.[2] ? n + 0.5 : found?.[0] && found[1] === undefined ? n : -n;
		i += size;
	}
	all.forEach((g, i) => { if (g.is === '_') g.syllable = all[i - 1]?.syllable ?? 0; });
};

/** @internal Does `change` to each syllable. */
export const each = <T extends Letter>(change: (s: T[], run: Run, before: T | undefined) => void) => (run: Run): void => {
	const all = run.glyphs as T[], out: T[] = [];
	for (let i = 0; i < all.length; ) {
		let j = i;
		while (j < all.length && all[j]!.syllable === all[i]!.syllable) j++;
		const s = all.slice(i, j);
		if (s[0]!.syllable > 0) change(s, run, out.at(-1));
		out.push(...s);
		i = j;
	}
	run.glyphs = out;
};

/** @internal Puts a dotted circle, of the kind `is`, where a letter lacks: at the start, but after an R that goes on top (`F`). */
export const circles = (is: string) => each((s, run) => {
	const { syllable } = s[0]!;
	if (syllable % 1 && run.index(0x25cc)) s.splice(+(s[0]!.is === 'F'), 0, Object.assign(run.fresh(0x25cc), { is, syllable }));
});

/** @internal Takes what is at `from` to `to`. */
export const move = <T>(list: T[], from: number, to: number): void => void list.splice(to, 0, ...list.splice(from, 1));

/** @internal From here on, features see past syllables. */
export const release = ({ glyphs }: Run): void => glyphs.forEach((g) => (g.syllable = 0));

/** @internal Tells kinds by lists of characters: `{ C: '\u1000-\u1020' }`. */
export const kinds = (lists: Readonly<Record<string, string>>, others = 'X'): ((code: number) => string) => {
	const tests = Object.entries(lists).map(([kind, list]) => [kind, new RegExp(`[${list}]`, 'u')] as const);
	return (code) => tests.find(([, test]) => test.test(String.fromCodePoint(code)))?.[0] ?? others;
};

/** @internal What can stand in for a letter. */
export const STANDS = '\\d\\xA0\\xD7\\u2010-\\u2014\\u25CC\\u25FB-\\u25FE';
