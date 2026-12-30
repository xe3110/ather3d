// The scripts of the Universal Shaping Engine, such as Javanese and Balinese: what their characters are, in one table made
// from Unicode's, and the engine's whole grammar.
import type { Run, Script } from './shape.ts';
import { STANDS } from './syllables.ts';
import { universal } from './universal.ts';

// Letters and digits are letters here, all else is nothing. This has those that are more: after how many characters, and
// what those from there on are. Beyond what universal.ts tells: C: a letter on top of the next, I, K: signs that join the
// next letter or end the syllable, X: one that only ends it; n: a sign below that belongs to its letter; l, t, m, r:
// consonants before, above, below and after, f, g, h: last ones above, below and after, u, v, w: signs of those; s: one on a symbol; L: a sign
// before; Q: a number, q: what joins it to the next; j, i, e, d, o: what joins hieroglyphs, is around and on them.
const TABLE = '2385AD3519abbP28abP29ab30ab428aabPPaaaaSSS4hhDhhhhhhgAv219aapPa57lmSfftSSSS1KPaPPaaaabbabPpppppaAAAAAAaAA2D128AAAfT47NPaabbbbaappppaaH38sssssssss12AfT30SSSabpPaaPISS56NPaaPPPaPaffXX48SSPpppPPbfffffffLLun152AAA1DDDDDDAADDDDATDDDDDDD4D4OOACCTAA1014A3214H31362a3H4A23PPbaP4b83TT50rPPPPPPPPPPPPPPPHA96aaaaaDDD25bbbabbbbfffhP44AAfT47NPPaabbppamrmH104Aaaabappabrltm12f8fh98b1bba2bb5bA1A41pbapP5TI236PPaPPbPP1Tb24083bbb1ab5PDDA40nnn4I809aaaaa317aa339TATCC51aaaabbbbbbaaaaH11QQQQQQQQQQQQQQQQQQQQ10a2aa10qAAT45PpPbbaaPPHn7b61AAA36bbbaapbaabaaIN16PP44n12AAT48PpPbbbbbbaaaaH1FF5vnab1pA92PPPbaaaaAHNN6A2b157APpPbbaaaanb21AAAA55nn1PPaPPPP2pp2ppH9P10PP2AAAAAAA3AAAAA67Paabbbbbb1p2p1ppPT1TTAnIFnO13AD82PpPbbbbbbaaPPHAATn23u1CC78PpPbbbbbbpappPpAAAHn235PpPbbbb2ppppAATHn27bb82PPPbbbbbbaaPPATHa106ATapPbbaaaaHn101mltPPaabbpabaaa256PpPbbbbaaaaATHn245PPPPPp1pp2AAPIFrFrn141PpPbbbb2aaPPTTH3p28abbaaaaaab40vbAAAATCSSSSG5G1I9abbaaaPPbbb40FFFFFFggggggggggggATNI198aPbbaPaP199Paabbbbb1aaaaAATH82SSSSSSSSSSSSSSSSSSSSSS1SSSSSSSbpbaPAA122aaaaab3a1aa1aAAnabIFm66PPPPP1aa1PPATI346GabpP9AAFT48PPaabbb3ppaPI23N5333jjjjjjjiejjj4d6ooooooooooooooo11464aaaaaaaaaaaallrAmb2560AAAAAAA521TTT40PP482n1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb7DDDD19722nn9361AAAAAAA375A61AAAA508aaaa254bb';
let table: Map<number, string> | undefined;
const kindOf = (code: number): string => {
	if (!table) {
		table = new Map();
		let at = 0;
		for (const [, skip, those] of TABLE.matchAll(/(\d+)(\D+)/g)) {
			at += +skip!;
			for (const kind of those!) table.set(at++, kind);
		}
	}
	const is = (list: string): boolean => new RegExp(`[${list}]`, 'u').test(String.fromCodePoint(code));
	return table.get(code) ?? (code === 0x200c ? 'J' : is(STANDS) ? 'G' : is('\\u{13000}-\\u{143FF}') ? 'E' : is('\\p{L}\\p{N}') ? 'B' : 'O');
};

const LETTER = 'N*n*(?:(?:[HIK]B|S)N*n*)*', REST = `${LETTER}(?:[IX]|l?t?m?r?(?:H|p*a*b*P*)L*A*D*T*(?:KB)*(?:K|f*g*h*(?:u+v*|v+|w)?))`, SIGN = 'Ed?o?e*';
const SYLLABLE = new RegExp(`(?:i*${SIGN}(?:ji*(?:${SIGN})?)*|[OGi]s+|(?:[FC]?[BG]|[Oi])${REST}|Q(?:qQ)*q?)J?|(w)|(F?(?:s+|q(?:Qq)*Q?|${REST})J?)`, 'y');

/** Letters with a sign that makes them look like others. */
const ALIKE = /\u{11005}(?=\u{11038})|\u{1100B}(?=\u{1103E})|\u{1100F}(?=\u{11042})|\u{11680}(?=[\u{116AD}\u{116B4}\u{116B5}])|\u{11686}(?=\u{116B2})|\u{11200}(?=[\u{1122C}\u{11231}\u{11233}])|\u{11206}(?=\u{1122C})|\u{1122C}(?=[\u{11230}\u{11231}])|\u{11240}(?=\u{1122E})|\u{112B0}(?=[\u{112E0}\u{112E5}-\u{112E8}])|\u{11481}(?=\u{114B0})|\u{114AA}(?=[\u{114B5}\u{114B6}])|[\u{1148B}\u{1148D}](?=\u{114BA})|[\u{11600}\u{11601}](?=[\u{11639}\u{1163A}])/gu;

/** Letters' forms by the syllables beside theirs, in the few fonts that have such. */
const forms = ({ glyphs }: Run): void => {
	const all = new Set(glyphs.map((g) => Math.floor(g.syllable)));
	for (const g of glyphs) if (g.syllable > 0) {
		const n = Math.floor(g.syllable), after = all.has(n + 1);
		g.may = all.has(n - 1) ? (after ? 'medi' : 'fina') : after ? 'init' : 'isol';
	}
};

/** Those that this browser knows, by what fonts call them. */
const names = (): Script['names'] => Object.fromEntries('Ahom Bali Batk Berf Bhks Brah Bugi Buhd Cakm Cham Cpmn Diak Dogr Dupl Egyp Elym Gara Gong Gonm Gran Gukh Hano Hmng Hmnp Java Kali Kawi Khar Khoj Kits Krai Kthi Lana Lepc Limb Mahj Maka Marc Medf Modi Mtei Mult Nagm Nand Newa Onao Plrd Rjng Saur Shrd Sidd Sidt Sind Sogo Soyo Sund Sunu Sylo Tagb Takr Tale Tavt Tayo Tfng Tglg Tirh Tnsa Todr Tols Toto Tutg Vith Wcho Yezi Zanb'.split(' ').flatMap((name) => {
	try {
		return new RegExp(`\\p{Script=${name}}`, 'u') && [[name, [name.toLowerCase()]]];
	} catch {
		return [];
	}
}));

/**
 * For `shaperOf()`: the scripts that are written in syllables and have no rules of their own here, such as Balinese,
 * Batak, Buginese, Chakma, Cham, Grantha, Javanese, Lepcha, Limbu, Meetei Mayek, Newa, Sundanese, Tagalog, Tai Tham,
 * Tirhuta and Egyptian hieroglyphs: all that Microsoft's Universal Shaping Engine is for, but those of `joinedScripts`.
 */
export const otherScripts: Script = universal(names(), kindOf, (text) => text.replace(ALIKE, '$&\u25CC').replace(/(\u1A60)([\u1A75-\u1A7F]+)/g, '$2$1'), SYLLABLE, forms);
