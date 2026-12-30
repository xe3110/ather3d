// Scripts whose letters join like Arabic ones, but are set as the Universal Shaping Engine does.
import { joinLetters } from './joining.ts';
import type { Script } from './shape.ts';
import { kinds } from './syllables.ts';
import { universal } from './universal.ts';

const join = joinLetters(
	/[\u0840\u0846\u0847\u0849\u0854\u0856-\u0858\u{10AC5}\u{10AC7}\u{10AC9}\u{10ACA}\u{10ACE}-\u{10AD2}\u{10ADD}\u{10AE1}\u{10AE4}\u{10AEF}\u{10B81}\u{10B83}-\u{10B85}\u{10B89}\u{10B8C}\u{10B8E}\u{10B8F}\u{10B91}\u{10BA9}-\u{10BAC}\u{10D22}\u{10F33}\u{10F54}\u{10F74}\u{10F75}\u{10FB4}-\u{10FB6}\u{10FB9}\u{10FBA}\u{10FBD}\u{10FC2}\u{10FC3}\u{10FC9}]/u,
	/[\u07F4\u07F5\u1880-\u1884\uA873\u{10AC6}\u{10ACB}\u{10ACC}\u{10AE2}\u{10AE3}\u{10F45}\u{10FB1}\u{10FB7}\u{10FC0}]/u,
	/[\p{L}\u1807\u180A\u200D\u{10AEB}-\u{10AEE}\u{10BAD}\u{10BAE}\u{10F51}-\u{10F53}\u{10FCA}\u{10FCB}]/u,
	/[\uA872\u{10ACD}\u{10AD7}\u{10D00}\u{10FCB}]/u,
);

/** For `shaperOf()`: Mongolian, N'Ko, Adlam, Hanifi Rohingya, Phags-pa, Mandaic, Manichaean, Psalter Pahlavi, Sogdian, Old Uyghur and Chorasmian. Set in lines from top to bottom by `createColumnGeometry()`. */
export const joinedScripts: Script = universal(
	{ Mong: ['mong'], Nkoo: ['nko '], Adlm: ['adlm'], Rohg: ['rohg'], Phag: ['phag'], Mand: ['mand'], Mani: ['mani'], Phlp: ['phlp'], Sogd: ['sogd'], Ougr: ['ougr'], Chrs: ['chrs'] },
	kinds({ _: '\\u180B-\\u180D\\u180F', N: '\\u1885\\u1886\\u{10D27}\\u{1E944}-\\u{1E94A}', n: '\\u0859-\\u085B\\u18A9\\u{10AE5}\\u{10AE6}\\u{10F82}-\\u{10F85}', A: '\\u07EB-\\u07F3\\u07FD\\u{10D24}-\\u{10D26}', D: '\\u{10F46}-\\u{10F50}' }, 'B'),
	undefined, undefined,
	(run) => {
		join(run);
		// Mongolian signs that pick another form take that of their letter.
		run.glyphs.forEach((g, i, all) => { if (i && /[\u180B-\u180D\u180F]/.test(String.fromCodePoint(g.code))) g.may = all[i - 1]!.may; });
	},
);
