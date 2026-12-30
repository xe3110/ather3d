// The fonts of the computer, for words in drawings where no browser has them: in Node and the like. Loaded on demand.
import { readCFF } from '../text/cff.ts';
import { parseFont, type Font } from '../text/font.ts';
import type { Hand, Typeface } from './words.ts';

interface Files { readdirSync(path: string, options: { recursive: boolean }): string[]; readFileSync(path: string): Uint8Array }
const plain = (name: string): string => name.toLowerCase().replace(/[\s_"'-]/g, '');
const SERIF = ['timesnewroman', 'times', 'liberationserif', 'dejavuserif', 'notoserif', 'freeserif'], SANS = ['arial', 'helvetica', 'liberationsans', 'dejavusans', 'notosans', 'freesans', 'segoeui', 'roboto', 'opensans'], MONO = ['couriernew', 'cour', 'courier', 'liberationmono', 'dejavusansmono', 'notosansmono', 'freemono', 'menlo', 'consola'];
/** Those that stand in for others, or have shorter names as files. */
const ALIKE: Readonly<Record<string, readonly string[]>> = { serif: SERIF, sansserif: SANS, systemui: SANS, uisansserif: SANS, monospace: MONO, times: SERIF, timesnewroman: SERIF, helvetica: ['helvetica', ...SANS], arial: SANS, couriernew: MONO, courier: MONO, consolas: ['consola', ...MONO], cursive: ['comicsansms', 'comic', ...SANS], fantasy: ['impact', ...SANS] };
/** For letters that the others don't have. */
const WIDE = [...SANS, 'arialunicode', 'applesymbols', 'segoeuisymbol', 'seguisym', 'dejavusans', 'msyh', 'msgothic', 'malgun', 'pingfang', 'hiraginosansgb', 'applesdgothicneo', 'notosanscjkregular', 'notosanscjkjpregular', 'wqyzenhei', 'geezapro', 'kohinoor'];

/** @internal Looks for the fonts there are. None without any, or without a way to read files. */
export function systemFonts(): ((hand: Hand) => Typeface) | undefined {
	const host = (globalThis as { process?: { env: Record<string, string | undefined>; getBuiltinModule?(name: string): unknown } }).process, fs = host?.getBuiltinModule?.('node:fs') as Files | undefined;
	if (fs !== of) (of = fs), (found = fs && look(fs, host!.env));
	return found;
}
let of: Files | undefined, found: ((hand: Hand) => Typeface) | undefined;
function look(fs: Files, env: Readonly<Record<string, string | undefined>>): ((hand: Hand) => Typeface) | undefined {
	const { HOME = '', SystemRoot = 'C:\\Windows', LOCALAPPDATA = '' } = env, files = new Map<string, string>();
	for (const dir of ['/System/Library/Fonts', '/Library/Fonts', `${HOME}/Library/Fonts`, '/usr/share/fonts', '/usr/local/share/fonts', `${HOME}/.fonts`, `${HOME}/.local/share/fonts`, `${SystemRoot}\\Fonts`, `${LOCALAPPDATA}\\Microsoft\\Windows\\Fonts`]) {
		try {
			for (const path of fs.readdirSync(dir, { recursive: true })) { const [, name] = /([^\\/]+)\.(?:tt[fc]|ot[fc])$/i.exec(path) ?? []; if (name && !files.has(plain(name))) files.set(plain(name), `${dir}/${path}`); }
		} catch {
			// Not on this computer.
		}
	}
	const read = new Map<string, Font | undefined>();
	/** One of a family, in a style: a file of its own, or one of those in a file. */
	const open = (family: string, bold: boolean, slanted: boolean): Font | undefined => {
		const ends = bold ? (slanted ? ['bolditalic', 'boldoblique', 'bi', 'z'] : ['bold', 'bd', 'b']) : slanted ? ['italic', 'oblique', 'i'] : ['', 'regular'], own = ends.map((e) => files.get(family + e)).find(Boolean), path = own ?? files.get(family) ?? files.get(`${family}regular`), key = `${path} ${bold} ${slanted}`;
		if (!path) return undefined;
		if (read.has(key)) return read.get(key);
		let font: Font | undefined;
		try {
			const bytes = fs.readFileSync(path), v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			if (v.getUint32(0) === 0x74746366) {
				// Several in one: the first of them is made the one that fits.
				for (let i = 0; i < v.getUint32(8); i++) {
					const at = v.getUint32(12 + i * 4);
					let style = 0;
					for (let t = 0; t < v.getUint16(at + 4); t++) if (v.getUint32(at + 12 + t * 16) === 0x68656164) style = v.getUint16(v.getUint32(at + 20 + t * 16) + 44);
					if ((style & 3) === +bold + 2 * +slanted) { v.setUint32(12, at); break; }
				}
			}
			try { font = parseFont(bytes); font.glyph('n'); } catch { font = parseFont(bytes, readCFF); font.glyph('n'); }
		} catch {
			// Another kind of font: the next one will do.
			font = undefined;
		}
		read.set(key, font);
		return font;
	};
	const sets = new Map<string, Typeface | undefined>();
	const fontFor = ({ font: [before, families] }: Hand): Typeface | undefined => {
		const key = `${before} ${families}`;
		if (sets.has(key)) return sets.get(key);
		const bold = /bold|[6-9]00/.test(before), slanted = /italic|oblique/.test(before), names = [...families.split(',').map(plain), 'sansserif'].flatMap((f) => [f, ...(ALIKE[f] ?? [])]), first = names.map((f) => open(f, bold, slanted)).find(Boolean), all: (Font | undefined)[] = [first];
		let next = 0;
		const own: Typeface | undefined = first && { ascent: first.ascent, descent: first.descent, glyph(char) { for (let i = 0; ; i++) { if (i === all.length) { if (next === WIDE.length) return first.glyph(char); all.push(open(WIDE[next++]!, bold, slanted)); } if (all[i]?.index(char)) return all[i]!.glyph(char); } } };
		sets.set(key, own);
		return own;
	};
	const or = fontFor({ font: ['', 'sans-serif'] });
	return or && ((hand) => fontFor(hand) ?? or);
}
