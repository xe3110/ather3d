// Arabic letters: each takes one of four forms, by whether those beside it join on to it.
import { FORMS, joinLetters } from './joining.ts';
import type { Script } from './shape.ts';

/** Letters that join only the one before them, and those that join none. */
const RIGHT = /[\u0622-\u0625\u0627\u0629\u062F-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06C0\u06C3-\u06CB\u06CD\u06CF\u06D2\u06D3\u06D5\u06EE\u06EF\u0759-\u075B\u076B\u076C\u0771\u0773\u0774\u0778\u0779\u0870-\u0882\u088E\u08AA-\u08AC\u08AE\u08B1\u08B2\u08B9\u{10EC2}]/u, ALONE = /[\u0621\u0674\u06E5\u06E6\u0887\u0888\u08AD\u08C9]/;

/** For `shaperOf()`: Arabic, Persian, Urdu and all else that is written with these letters. */
export const arabic: Script = {
	names: { Arab: ['arab'] },
	// The doubling mark goes under the vowel marks, and a hamza under all.
	prepare: (text) => text.normalize('NFC').replace(/\p{M}{2,}/gu, (marks) => {
		const rank = (c: string): number => (/[\u0655\u06E3\u08CF\u08D3]/.test(c) ? 0 : /[\u0654\u0658\u06DC\u06E7\u06E8\u08CA\u08CB\u08CD\u08CE]/.test(c) ? 1 : c === '\u0651' ? 2 : 3);
		return [...marks].sort((a, b) => rank(a) - rank(b)).join('');
	}),
	joiners: 1,
	steps: [joinLetters(RIGHT, ALONE), ...FORMS],
};
