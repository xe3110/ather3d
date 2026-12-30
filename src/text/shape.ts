// Puts letters together as a font's own tables say: ligatures, letters that change with their neighbors, marks on their
// letters. What is common to all scripts; those that need more say so in a `Script` of their own.
import type { Font } from './font.ts';
import { bits, oldKerning, readTable, type TableReader } from './layout.ts';
import { leftToRight, levelsOf, mirrored } from './order.ts';

/** A glyph and where it goes, in ems: how far off its place in the line it is drawn, and how far on the next one starts. */
export interface PlacedGlyph {
	readonly glyph: number;
	readonly x: number;
	readonly y: number;
	readonly advance: number;
}

/** @internal A glyph on its way. */
export interface Glyph {
	/** The character it came from. */
	readonly code: number;
	id: number;
	/** 1: a letter, 2: letters joined, 3: a mark, 4: a part of a letter. */
	kind: number;
	/** The features that need a glyph's leave it gives it to, one after another. */
	may: string;
	/** Whether it was joined from others (1), and since then parted into several (2). */
	made: number;
	changed: boolean;
	/** Which joined letters it is or stands on, which of them it stands on, and how many they are. */
	joined: number;
	part: number;
	parts: number;
	syllable: number;
	x: number;
	y: number;
	advance: number;
	/** What it follows up and down, and whether it sits on that, wherever it is. */
	on: Glyph | undefined;
	sits: boolean;
}
/** @internal Letters of one script and one direction. */
export interface Run {
	glyphs: Glyph[];
	/** The script, by the name fonts use. */
	readonly tag: string;
	/** Whether the font has the feature, and whether it would do something to these glyphs, were they alone. */
	would(feature: string, ids?: readonly number[]): boolean;
	/** The glyph of a character. */
	index(code: number): number;
	readonly fresh: (code: number) => Glyph;
}
/** What a script needs beyond its font's features. */
export interface Script {
	/** Its names by ISO 15924 (`Arab`), and what fonts call it, the best first (default the same). */
	readonly names: Readonly<Record<string, readonly string[]>>;
	/** Letters as they go in. */
	readonly prepare?: (text: string, font: Font) => string;
	/** What is done, one after another: features (all those of a line together; `?` before those only for the glyphs that allow them, and past a `&` those that see no syllables and no joiners), or anything else. */
	readonly steps: readonly (string | ((run: Run) => void))[];
	/** Keeps the width of marks, or only what `GPOS` gives them. */
	readonly wideMarks?: boolean | 'given';
	/** Features see the joiners between letters: 1 for U+200D, 2 for U+200C too. */
	readonly joiners?: number;
	/** Leaves fonts alone that weren't made for these letters. */
	readonly strict?: boolean;
	/** The last thing done, when all glyphs have their place. */
	readonly finish?: (glyphs: Glyph[]) => Glyph[];
	/** Rules for all scripts, of a font that has what they need. */
	readonly rules?: (font: Font) => Rules | undefined;
}
/** @internal What takes the place of a font's `GSUB` and `GPOS` tables, or adds to them. Glyphs are in the order they are read. */
export interface Rules {
	/** Changes the letters, in place of `GSUB` and of all that scripts do. */
	readonly change?: (run: Run, rtl: boolean) => void;
	/** Moves them closer or apart, in place of the font's `kern` table, and with `alone` of `GPOS` too. */
	readonly space?: (glyphs: Glyph[], rtl: boolean) => void;
	readonly alone?: boolean;
	/** Whether those move marks as well. */
	readonly marks?: boolean;
	/** Moves them when all else is in place. */
	readonly finish?: (glyphs: Glyph[], rtl: boolean) => void;
}

type Lookup = readonly [type: number, flags: number, marks: number, tables: readonly number[]];
type Tester = (glyph: Glyph) => boolean;

/*! Letter shaping follows HarfBuzz (Old MIT license), Copyright (c) Google, Inc. and others. */
const PLAIN: Script = { names: Object.fromEntries('Latn Cyrl Grek Hebr Armn Geor Thai Hang Hani Hira Kana'.split(' ').map((s) => [s, [s === 'Hira' ? 'kana' : s.toLowerCase()]])), steps: ['ccmp locl rlig calt clig liga rclt'] };
/** @internal Stands for a glyph that is gone. */
export const GONE = 0xffff;
const ONCE = 'abvm blwm curs dist kern mark mkmk';

/**
 * For `createTextGeometry()`'s `shape`: sets a line as the font's `GSUB` and `GPOS` tables ask, right-to-left words
 * turned round. `scripts` adds what the letters of some need: `shaperOf(font, [arabic, indic])`.
 */
export function shaperOf(font: Font, scripts: readonly Script[] = []): (line: string) => PlacedGlyph[] {
	const em = font.table('head')!.getUint16(18), wide = font.table('hhea')!.getUint16(34), widths = font.table('hmtx')!, def = font.table('GDEF'), gdef = def && readTable(def), old = oldKerning(font), { style } = font;
	const all = [...scripts, PLAIN], known = all.flatMap((script) => Object.entries(script.names).map(([name, tags]) => ({ script, tags, is: new RegExp(`\\p{Script=${name}}`, 'u') })));
	const kindOf = (id: number, code: number): number => (gdef && gdef.u16(4) ? gdef.kind(gdef.u16(4), id) : /\p{Mn}/u.test(String.fromCodePoint(code)) ? 3 : 1);
	const fresh = (code: number, id = font.index(String.fromCodePoint(code))): Glyph => ({ code, id, kind: kindOf(id, code), may: '', made: 0, changed: false, joined: 0, part: 0, parts: 1, syllable: 0, x: 0, y: 0, advance: 0, on: undefined, sits: false });
	let joins = 0;

	/** One of the two tables: what features it has for a script, and how to apply them. */
	const engine = (name: string) => {
		const view = font.table(name), places = name === 'GPOS';
		if (!view) return undefined;
		const t: TableReader = readTable(view), { u16, i16, u32, list, covered, kind } = t, [scriptsAt, featuresAt, lookupsAt] = [u16(4), u16(6), u16(8)] as [number, number, number];
		const lookups = (lookupsAt ? list(lookupsAt) : []).map((offset): Lookup => {
			const o = lookupsAt + offset, type = u16(o), tables = list(o + 4).map((s) => o + s), far = type === (places ? 9 : 7);
			return [far ? u16(tables[0]! + 2) : type, u16(o + 2), u16(o + 6 + tables.length * 2), far ? tables.map((s) => s + u32(s + 4)) : tables];
		});
		const swaps = style?.swaps(view), text = (o: number): string => String.fromCharCode(...[0, 1, 2, 3].map((k) => view.getUint8(o + k)));
		/** The lookups of each feature that `tag` has, unless the font wants another language. */
		const features = (tag: string): Map<string, number[]> | undefined => {
			for (let i = 0; i < u16(scriptsAt); i++) {
				const o = scriptsAt + 2 + i * 6;
				if (text(o) !== tag) continue;
				const at = scriptsAt + u16(o + 4), lang = at + u16(at);
				return new Map(lang === at ? [] : list(lang + 4).map((n) => [text(featuresAt + 2 + n * 6), list((swaps?.get(n) ?? featuresAt + u16(featuresAt + 6 + n * 6)) + 2)]));
			}
			return undefined;
		};
		/** What a style adds: the offset at `o` is to a table that says so, from `base`. */
		const more = (o: number, base: number): number => (style && u16(o) ? Math.round(style.nudge(view, base + u16(o))) : 0);
		const value = (g: Glyph, format: number, o: number, base: number): void => {
			for (const [bit, key] of [[1, 'x'], [2, 'y'], [4, 'advance'], [8, ''], [16, 'x'], [32, 'y'], [64, 'advance']] as const) if (format & bit) {
				if (key) g[key] += bit < 8 ? i16(o) : more(o, base);
				o += 2;
			}
		};
		/** The glyphs a rule wants before, at and after a place, what else to do there, and how to tell each. */
		type Rule = readonly [back: readonly number[], input: readonly number[], ahead: readonly number[], then: number, is: (part: 0 | 1 | 2, wanted: number, id: number) => boolean];
		const rules = (o: number, chain: boolean, id: number): Rule[] => {
			const format = u16(o), parse = (p: number, first: number, is: Rule[4]): Rule => {
				const next = (less: number): number[] => {
					const n = Math.max(0, u16(p) - less), out = Array.from({ length: n }, (_, i) => u16(p + 2 + i * 2));
					p += 2 + n * 2;
					return out;
				};
				if (chain) return [next(0), next(first), next(0), p, is];
				const n = u16(p) - first;
				return [[], Array.from({ length: n }, (_, i) => u16(p + 4 + i * 2)), [], -p, is];
			};
			if (format === 3) return [parse(o + 2, 0, (_, wanted, g) => covered(o + wanted, g) !== undefined)];
			const n = covered(o + u16(o + 2), id);
			if (n === undefined) return [];
			const classes = format === 2 ? (chain ? [4, 6, 8] : [4, 4, 4]).map((k) => o + u16(o + k)) : undefined, sets = o + (format === 1 ? 4 : chain ? 10 : 6), k = classes ? kind(classes[1]!, id) : n;
			const set = k < u16(sets) ? u16(sets + 2 + k * 2) : 0;
			return set ? list(o + set).map((r) => parse(o + set + r, 1, (part, wanted, g) => (classes ? kind(classes[part]!, g) : g) === wanted)) : [];
		};
		/** Whether a lookup would do something to these glyphs alone. */
		const would = (n: number, ids: readonly number[]): boolean => {
			const [type, , , tables] = lookups[n]!;
			return tables.some((o) => {
				if (type === 5 || type === 6) return rules(o, type === 6, ids[0]!).some(([back, input, ahead, , is]) => {
					const rest = u16(o) === 3 ? ids : ids.slice(1);
					return !back.length && !ahead.length && input.length === rest.length && input.every((w, k) => is(1, w, rest[k]!));
				});
				const at = covered(o + u16(o + 2), ids[0]!);
				if (at === undefined || type !== 4) return at !== undefined && ids.length === 1;
				const set = o + u16(o + 6 + at * 2);
				return list(set).some((l) => u16(set + l + 2) === ids.length && ids.every((id, k) => !k || u16(set + l + 2 + k * 2) === id));
			});
		};
		/** Applies a lookup at `i`: gives where to go on, or nothing if it isn't for what is there. */
		const applyAt = (glyphs: Glyph[], n: number, i: number, leave: Tester, joiners: number, deep = 0): number | undefined => {
			const [type, flags, marks, tables] = lookups[n]!, g = glyphs[i]!;
			/** Whether the lookup looks past a glyph: kinds of them, or marks but for one kind. */
			const past = ({ kind: k, id }: Glyph): boolean => !!((k === 1 && flags & 2) || (k === 2 && flags & 4) || (k === 3 && (flags & 8 || (flags >> 8 && (!gdef!.u16(10) || kind0(gdef!.u16(10), id) !== flags >> 8)) || (flags & 16 && gdef!.covered(gdef!.u16(12) + gdef!.u32(gdef!.u16(12) + 4 + marks * 4), id) === undefined))));
			const kind0 = (o: number, id: number): number => gdef!.kind(o, id);
			if (past(g)) return undefined;
			/** The next `count` glyphs one way that pass `is`, or nothing. */
			const follow = (from: number, step: number, count: number, is: (g: Glyph, k: number) => boolean, around: boolean): number[] | undefined => {
				const out: number[] = [];
				for (let k = 0, at = from + step; k < count; at += step) {
					const next = glyphs[at];
					if (!next || (joiners >= 0 && g.syllable && next.syllable !== g.syllable)) return undefined;
					if (past(next)) continue;
					if ((around || leave(next)) && is(next, k)) out.push(at), k++;
					// Joiners and the like, which show nothing.
					else if (!(hidden(next) && (places || (next.code === 0x200d ? around || joiners < 1 : next.code !== 0x200c || (around && joiners < 2))))) return undefined;
				}
				return out;
			};
			const put = (glyph: Glyph, id: number, guess = glyph.kind): void => {
				(glyph.id = id), (glyph.changed = true), (glyph.kind = gdef?.u16(4) ? gdef.kind(gdef.u16(4), id) : guess);
			};
			/** Carries out a rule's lookups at the glyphs it matched. */
			const carry = (at: number[], then: number): number => {
				let found = at.map((k) => glyphs[k]!);
				const after = glyphs.length - at.at(-1)! - 1, p = Math.abs(then), records = then < 0 ? p + 2 : p, first = then < 0 ? p + 4 + (at.length - +!whole) * 2 : p + 2;
				for (let r = 0; r < u16(records) && deep < 8; r++) {
					const one = found[u16(first + r * 4)], where = one ? glyphs.indexOf(one) : -1, length = glyphs.length;
					if (where < 0) continue;
					applyAt(glyphs, u16(first + r * 4 + 2), where, leave, joiners, deep + 1);
					const more = glyphs.length - length;
					if (more > 0) found.splice(found.indexOf(one!) + 1, 0, ...glyphs.slice(where + 1, where + 1 + more));
					if (more < 0) found = found.filter((f) => glyphs.includes(f));
				}
				return Math.max(i + 1, glyphs.length - after);
			};
			let whole = false;
			const anchor = (o: number): [number, number] => (u16(o) === 3 ? [i16(o + 2) + more(o + 6, o), i16(o + 4) + more(o + 8, o)] : [i16(o + 2), i16(o + 4)]);
			/** Hangs the mark on `base`, whose anchor is at `to`. */
			const hang = (base: Glyph, own: number, to: number): number => {
				const [a, b] = [anchor(own), anchor(to)];
				(g.x = b[0] - a[0]), (g.y = b[1] - a[1] + base.y), (g.on = base), (g.sits = true);
				return i + 1;
			};
			for (const o of tables) {
				const format = u16(o);
				if (type === (places ? 7 : 5) || type === (places ? 8 : 6)) {
					whole = format === 3;
					for (const [back, input, ahead, then, is] of rules(o, type === (places ? 8 : 6), g.id)) {
						if (whole && !is(1, input[0]!, g.id)) continue;
						const rest = whole ? input.slice(1) : input, at = follow(i, 1, rest.length, (x, k) => is(1, rest[k]!, x.id), false);
						if (!at || !follow(i, -1, back.length, (x, k) => is(0, back[k]!, x.id), true) || !follow(at.at(-1) ?? i, 1, ahead.length, (x, k) => is(2, ahead[k]!, x.id), true)) continue;
						return carry([i, ...at], then);
					}
					continue;
				}
				const at = covered(o + u16(o + 2), g.id);
				if (at === undefined) continue;
				if (places) {
					if (type === 1) {
						const size = u16(o + 4);
						value(g, size, o + (format === 1 ? 6 : 8 + at * 2 * bits(size)), o);
						return i + 1;
					}
					if (type === 2) {
						const next = follow(i, 1, 1, (x) => !hidden(x), false)?.[0];
						if (next === undefined) return undefined;
						const [a, b] = [u16(o + 4), u16(o + 6)] as [number, number], size = 2 * bits(a), step = size + 2 * bits(b), other = glyphs[next]!;
						let pair: number | undefined, base = o;
						if (format === 1) {
							const set = o + u16(o + 10 + at * 2), found = t.range(set, other.id, 2 + step, 0);
							(pair = found && found + 2), (base = set);
						} else pair = o + 16 + (kind(o + u16(o + 8), g.id) * u16(o + 14) + kind(o + u16(o + 10), other.id)) * step;
						if (pair === undefined) continue;
						value(g, a, pair, base);
						value(other, b, pair + size, base);
						return next + +!!b;
					}
					if (type === 3) {
						const entry = u16(o + 6 + at * 4), before = entry ? follow(i, -1, 1, (x) => !hidden(x), true)?.[0] : undefined, one = before === undefined ? undefined : glyphs[before]!, from = one && covered(o + u16(o + 2), one.id), exit = from === undefined ? 0 : u16(o + 8 + from * 4);
						if (!one || !exit) continue;
						const [ex, ey] = anchor(o + exit), [nx, ny] = anchor(o + entry);
						if (rtl) {
							const d = ex + one.x;
							(one.advance -= d), (one.x -= d), (g.advance = nx + g.x);
						} else {
							const d = nx + g.x;
							(one.advance = ex + one.x), (g.advance -= d), (g.x -= d);
						}
						// Which of the two goes up or down to meet the other. One that something else held is let go the other way round.
						const [child, parent, y] = flags & 1 ? [one, g, ny - ey] : [g, one, ey - ny];
						const release = (c: Glyph): void => {
							const up = c.on;
							c.on = undefined;
							if (up && up !== parent) release(up), (up.y = -c.y), (up.on = c);
						};
						release(child);
						(child.on = parent), (child.y = y);
						if (parent.on === child) (parent.on = undefined), (parent.y = 0);
						return i + 1;
					}
					// A mark: on the letter before it, on a part of joined ones, or on a mark.
					const own = o + u16(o + 8), sort = u16(own + 2 + at * 4), mark = own + u16(own + 4 + at * 4), sorts = u16(o + 6);
					let j = i - 1;
					if (type === 6) {
						while (j >= 0 && past(glyphs[j]!)) j--;
					} else while (j >= 0 && (glyphs[j]!.kind === 3 || (hidden(glyphs[j]!) && covered(o + u16(o + 4), glyphs[j]!.id) === undefined))) j--;
					const base = glyphs[j], under = base && covered(o + u16(o + 4), base.id);
					if (!base || under === undefined) continue;
					if (type === 6 && !(base.kind === 3 && (g.joined === base.joined ? !g.joined || g.part === base.part : (g.joined && !g.part) || (base.joined && !base.part)))) continue;
					let list = o + u16(o + 10), row = under;
					if (type === 5) {
						list += u16(list + 2 + under * 2);
						const n = u16(list);
						row = (g.joined && g.joined === base.joined && g.part ? Math.min(n, g.part) : n) - 1;
					}
					const to = u16(list + 2 + (row * sorts + sort) * 2);
					if (!to) continue;
					return hang(base, mark, list + to);
				}
				if (type === 1) return put(g, format === 1 ? (g.id + i16(o + 4)) & 0xffff : u16(o + 6 + at * 2)), i + 1;
				const set = o + u16(o + 6 + at * 2);
				if (type === 3) return put(g, u16(set + 2)), i + 1;
				if (type === 2) {
					const ids = list(set);
					if (ids.length === 1) return put(g, ids[0]!), i + 1;
					const made = ids.map((id, k) => {
						const one = { ...g, made: g.made | 2 };
						put(one, id, g.kind === 2 ? 1 : g.kind);
						if (!g.joined) one.part = k;
						return one;
					});
					glyphs.splice(i, 1, ...made);
					return i + ids.length;
				}
				if (type === 8) {
					const back = list(o + 4), ahead = list(o + 6 + back.length * 2), ids = o + 8 + (back.length + ahead.length) * 2;
					if (!follow(i, -1, back.length, (x, k) => covered(o + back[k]!, x.id) !== undefined, true) || !follow(i, 1, ahead.length, (x, k) => covered(o + ahead[k]!, x.id) !== undefined, true)) continue;
					return put(g, u16(ids + 2 + at * 2)), i + 1;
				}
				for (const l of list(set)) {
					const o = set + l, count = u16(o + 2) - 1, rest = follow(i, 1, count, (x, k) => u16(o + 4 + k * 2) === x.id, false);
					// Marks on different parts of joined letters don't join.
					if (!rest || rest.some((k) => { const x = glyphs[k]!; return g.joined && g.part ? x.joined !== g.joined || x.part !== g.part : x.joined && x.part && x.joined !== g.joined; })) continue;
					if (!count) return put(g, u16(o)), (g.made = 1), i + 1;
					const parts = [g, ...rest.map((k) => glyphs[k]!)], others = parts.slice(1), onMarks = others.every((x) => x.kind === 3), letters = !(onMarks && (g.kind === 1 || g.kind === 3)), both = onMarks && g.kind === 3;
					const total = parts.reduce((sum, x) => sum + (x.kind === 2 ? x.parts : 1), 0), mine = letters ? ++joins : 0;
					let last = g.joined, size = g.kind === 2 ? g.parts : 1, sum = size, k = i + 1;
					for (const x of others) {
						for (; glyphs[k] !== x; k++) if (letters) (glyphs[k]!.part = sum - size + Math.min(glyphs[k]!.part || size, size)), (glyphs[k]!.joined = mine);
						(last = x.joined), (size = x.kind === 2 ? x.parts : 1), (sum += size);
						glyphs.splice(k, 1);
					}
					if (!both && last) for (let m = k; glyphs[m]?.joined === last && glyphs[m]!.part; m++) (glyphs[m]!.part = sum - size + Math.min(glyphs[m]!.part, size)), (glyphs[m]!.joined = mine);
					if (letters) (g.joined = mine), (g.part = 0), (g.parts = total);
					put(g, u16(o), letters ? 2 : g.kind);
					g.made = 1;
					return k;
				}
			}
			return undefined;
		};
		let rtl = false;
		/** Applies the lookups of some features together, in the font's order. */
		const apply = (run: Run, has: Map<string, number[]>, names: string, joiners: number, back: boolean): void => {
			rtl = back;
			const turns = new Map<number, string[]>();
			const [own, common] = names.split(' & '), all = new Set<number>();
			for (const some of [own!, common ?? '']) for (const name of some.split(' ')) for (const n of has.get(name.slice(-4)) ?? []) {
				turns.set(n, [...(turns.get(n) ?? []), name]);
				if (some === common) all.add(n);
			}
			for (const [n, by] of [...turns].sort(([a], [b]) => a - b)) {
				const free = by.some((name) => name.length === 4), leave: Tester = (g) => free || by.some((name) => g.may.includes(name.slice(1))), { glyphs } = run, see = all.has(n) ? -1 : joiners;
				if (lookups[n]![0] === 8 && !places) for (let i = glyphs.length - 1; i >= 0; i--) leave(glyphs[i]!) && applyAt(glyphs, n, i, leave, see);
				else for (let i = 0; i < glyphs.length; ) i = (leave(glyphs[i]!) ? applyAt(glyphs, n, i, leave, see) : undefined) ?? i + 1;
			}
		};
		const tags = Array.from({ length: u16(scriptsAt) }, (_, i) => text(scriptsAt + 2 + i * 6));
		return { features, apply, would, tags };
	};
	const hidden = (g: Glyph): boolean => !g.changed && /\p{DI}/u.test(String.fromCodePoint(g.code));
	const subs = engine('GSUB'), pos = engine('GPOS'), other: Script = { ...PLAIN };
	// Scripts that only the font tells of, by its names for them: `lao ` is Laoo.
	for (const tag of new Set([subs, pos].flatMap((from) => from?.tags ?? []))) try {
		const name = tag.trim().padEnd(4, tag.trim().at(-1));
		known.push({ script: other, tags: [tag], is: new RegExp(`\\p{Script=${name[0]!.toUpperCase()}${name.slice(1)}}`, 'u') });
	} catch {
		// Not a script's name.
	}
	const own: Rules = Object.assign({}, ...scripts.map((script) => script.rules?.(font)));

	/** Letters and their accents as one where the font has them so, or else in parts. */
	const whole = (text: string): string => text.normalize('NFC').replace(/.\p{M}*/gsu, (all) => {
		let [base, ...marks] = [...all.normalize('NFD')] as [string, ...string[]], done = '', rest = '', last = '';
		const sorted = (a: string, b: string): boolean => (a + b).normalize('NFD') === a + b;
		if (!font.index(base) || [...all].every((c) => font.index(c))) return all;
		for (const m of marks) {
			const one = (base + m).normalize('NFC');
			// One that has the same place as another before it stays on that.
			if (font.index(one) && [...one].length === 1 && (!last || !sorted(m, last))) base = one;
			else if (sorted('\u0345', m)) (done += base + rest), (base = m), (rest = last = '');
			else (rest += m), (last = m);
		}
		return done + base + rest;
	});
	/** The glyphs of one script's letters, from left to right. */
	const shape = (text: string, { script, tags }: { script: Script; tags: readonly string[] }, rtl: boolean): Glyph[] => {
		const pick = (from: ReturnType<typeof engine>): [string, Map<string, number[]>] => {
			for (const tag of [...tags, 'DFLT', 'dflt', 'latn']) {
				const has = from?.features(tag);
				if (has) return [tag, has];
			}
			return ['', new Map()];
		};
		const [tag, has] = pick(subs), [, puts] = pick(pos);
		if (script.strict && /DFLT|latn/.test(tag)) script = PLAIN;
		const chars = [...((!own.change && script.prepare?.(text, font)) || whole(text))].flatMap((c) => { const parts = [...c.normalize('NFD')]; return font.index(c) || !parts.every((p) => font.index(p)) ? c : parts; });
		const run: Run = { tag, fresh, index: (code) => font.index(String.fromCodePoint(code)), glyphs: chars.map((c) => fresh(mirrored(c, +rtl).codePointAt(0)!)), would: (feature, ids) => !!has.get(feature)?.some((n) => !ids || subs!.would(n, ids)) };
		if (own.change) {
			own.change(run, rtl);
			// Apple's own way to move letters still wants to know where others were.
			if (pos && !own.alone) run.glyphs = run.glyphs.filter((g) => g.id !== GONE);
			if (gdef?.u16(4)) for (const g of run.glyphs) g.kind = gdef.kind(gdef.u16(4), g.id);
		} else for (const step of ['rvrn', rtl ? 'rtla rtlm' : 'ltra ltrm', ...script.steps]) typeof step === 'string' ? subs?.apply(run, has, step, script.joiners ?? 0, rtl) : step(run);
		const { glyphs } = run;
		for (const g of glyphs) (g.advance = hidden(g) || g.id === GONE ? 0 : widths.getUint16(Math.min(g.id, wide - 1) * 4) + (style ? Math.round(style.wider(g.id)) : 0)), (g.syllable = 0);
		// Marks stand on their letter, so take no room of their own.
		const narrow = (): void => glyphs.forEach((g) => { if (g.kind === 3) !pos && !rtl && !own.change && (g.x -= g.advance), (g.advance = 0); });
		const keep = own.marks || (own.change ? script !== PLAIN || !tags.length : script.wideMarks);
		if (keep === 'given') narrow();
		if (!own.alone) pos?.apply(run, puts, ONCE, 0, rtl);
		if (own.alone || (own.space && !puts.has('kern'))) own.space!(glyphs, rtl);
		else if (old && !puts.has('kern')) {
			const letters = glyphs.filter((g) => g.kind !== 3);
			letters.forEach((g, i) => {
				const closer = (i && old(letters[i - 1]!.id, g.id)) || 0;
				g.advance += closer;
				if (!rtl) g.x += closer;
			});
		}
		if (!keep) narrow();
		// What hangs on others goes where they are: marks already have the height that what they are on had then.
		const risen = new Map<Glyph, number>(), settle = (g: Glyph): number => {
			const known = risen.get(g), { on } = g;
			if (known !== undefined || !on) return known ?? 0;
			risen.set(g, 0);
			const up = settle(on) + (g.sits ? 0 : on.y);
			risen.set(g, up);
			if (g.sits) {
				g.x += on.x;
				for (let k = glyphs.indexOf(on), end = glyphs.indexOf(g); k < end; k++) g.x += rtl ? glyphs[k + 1]!.advance : -glyphs[k]!.advance;
			}
			return up;
		};
		glyphs.forEach(settle);
		for (const [g, up] of risen) g.y += up;
		let shown = glyphs.filter((g) => !hidden(g) && g.id !== GONE);
		if (script.finish) shown = script.finish(shown);
		if (!own.marks) own.finish?.(shown, rtl);
		return rtl ? shown.reverse() : shown;
	};

	return (line) => {
		const [chars, levels] = levelsOf(line), runs: { text: string; level: number; kind: (typeof known)[number] | undefined }[] = [];
		chars.forEach((c, i) => {
			const last = runs.at(-1), kind = known.find(({ is }) => is.test(c));
			// What belongs to no script goes with what is before it.
			if (last && last.level === levels[i] && (!kind || !last.kind || last.kind === kind)) (last.text += c), (last.kind ??= kind);
			else runs.push({ text: c, level: levels[i]!, kind: kind ?? last?.kind });
		});
		return leftToRight(runs.map(({ level }) => level)).flatMap((i) => shape(runs[i]!.text, runs[i]!.kind ?? { script: PLAIN, tags: [] }, runs[i]!.level === 1)).map(({ id, x, y, advance }) => ({ glyph: id, x: x / em, y: y / em, advance: advance / em }));
	};
}
