// The rules that Apple's own fonts carry in place of `GSUB` and `GPOS`: `morx` changes letters, `kerx` and `kern` move them.
// Most of them are small machines that read a line glyph by glyph.
import type { Font } from './font.ts';
import { GONE, type Glyph, type Run, type Script } from './shape.ts';

/** What each way to rearrange moves from the start and from the end of what is marked: 3 is two of them turned round. */
const TURNS = [0, 0x10, 1, 0x11, 0x20, 0x30, 2, 3, 0x12, 0x13, 0x21, 0x31, 0x22, 0x32, 0x23, 0x33];

/** What the lookup table at `at` gives a glyph. */
const lookup = (v: DataView, at: number, glyph: number): number | undefined => {
	const u16 = (o: number): number => v.getUint16(at + o), format = u16(0);
	if (!format) return at + 4 + glyph * 2 <= v.byteLength ? u16(2 + glyph * 2) : undefined;
	if (format === 8) return glyph >= u16(2) && glyph < u16(2) + u16(4) ? u16(6 + (glyph - u16(2)) * 2) : undefined;
	if (format > 6) return undefined;
	const size = u16(2);
	for (let a = 0, b = u16(4) - 1; a <= b; ) {
		const m = (a + b) >> 1, o = 12 + m * size, first = format === 6 ? u16(o) : u16(o + 2);
		if (glyph < first) b = m - 1;
		else if (glyph > u16(o)) a = m + 1;
		else return format === 6 ? u16(o + 2) : format === 2 ? u16(o + 4) : glyph === GONE ? undefined : u16(u16(o + 4) + (glyph - first) * 2);
	}
	return undefined;
};

/** Runs the machine at `at`: `act` is told where it is, and the flags and place of what follows from the step it takes there; it can move on by itself. The older kind has shorter numbers. */
const drive = (v: DataView, at: number, extra: number, glyphs: Glyph[], act: (i: number, flags: number, entry: number) => number, old = false): void => {
	const [count, classes, states, entries] = [0, 1, 2, 3].map((k) => (old ? v.getUint16(at + k * 2) : v.getUint32(at + k * 4))) as [number, number, number, number];
	for (let i = 0, state = 0, turns = 0, most = 64 + glyphs.length * 32; ; ) {
		const id = glyphs[i]?.id, first = old ? v.getUint16(at + classes) : 0;
		const kind = id === undefined ? 0 : id === GONE ? 2 : !old ? lookup(v, at + classes, id) ?? 1 : id >= first && id < first + v.getUint16(at + classes + 2) ? v.getUint8(at + classes + 4 + id - first) : 1;
		const cell = state * count + (kind < count ? kind : 1), entry = at + entries + (old ? v.getUint8(at + states + cell) : v.getUint16(at + states + cell * 2)) * (4 + extra * 2), flags = v.getUint16(entry + 2);
		state = old ? (v.getUint16(entry) - states) / count : v.getUint16(entry);
		const next = act(i, flags, entry + 4);
		if (id === undefined) break;
		i = next + +(!(flags & 0x4000) || ++turns > most);
	}
};

const rules = (font: Font) => {
	const morx = font.table('morx'), kerx = font.table('kerx'), kern = font.table('kern'), ankr = font.table('ankr');
	/** Goes through a table's parts the way each asks for. */
	const turned = (glyphs: Glyph[], back: boolean, run: () => void): void => {
		if (back) glyphs.reverse();
		run();
		if (back) glyphs.reverse();
	};
	const change = ({ glyphs, fresh }: Run, rtl: boolean): void => {
		const v = morx!, u16 = (o: number): number => v.getUint16(o), u32 = (o: number): number => v.getUint32(o), put = (g: Glyph | undefined, id: number | undefined): void => {
			if (g && id !== undefined && g.id !== id) (g.id = id), (g.changed = true);
		};
		// The doubling mark goes before the vowel marks.
		glyphs.forEach((g, i) => {
			let k = i;
			while (k && g.code === 0x651 && glyphs[k - 1]!.code >= 0x64b && glyphs[k - 1]!.code < 0x651) k--;
			glyphs.splice(k, 0, ...glyphs.splice(i, 1));
		});
		for (let c = 0, chain = 8; c < u32(4); c++, chain += u32(chain + 4)) for (let s = 0, o = chain + 16 + u32(chain + 8) * 12; s < u32(chain + 12); s++, o += u32(o)) {
			const flags = u32(o + 4), at = o + 12, type = flags & 255, more = at + (type > 0 ? u32(at + 16) : 0);
			if (!(u32(o + 8) & u32(chain)) || (flags >>> 29 & 5) === 4) continue;
			turned(glyphs, !!(flags & 0x40000000) !== (rtl && !(flags & 0x10000000)), () => {
				let mark = -1, end = 0;
				const list: number[] = [];
				if (type === 0) {
					mark = 0;
					drive(v, at, 0, glyphs, (i, f) => {
						if (f & 0x8000) mark = i;
						if (f & 0x2000) end = Math.min(i + 1, glyphs.length);
						const turn = TURNS[f & 15]!, a = turn >> 4, b = turn & 15, l = Math.min(2, a), r = Math.min(2, b);
						if (turn && end - mark >= l + r) {
							const all = glyphs.slice(mark, end), start = all.splice(0, l), last = all.splice(all.length - r, r);
							glyphs.splice(mark, end - mark, ...(b > 2 ? last.reverse() : last), ...all, ...(a > 2 ? start.reverse() : start));
						}
						return i;
					});
				} else if (type === 1) drive(v, at, 2, glyphs, (i, f, e) => {
					if (i < glyphs.length || mark >= 0) for (const [k, where] of [[0, Math.max(0, mark)], [2, Math.min(i, glyphs.length - 1)]] as const) if (u16(e + k) !== GONE) put(glyphs[where], lookup(v, more + u32(more + u16(e + k) * 4), glyphs[where]!.id));
					if (f & 0x8000) mark = i;
					return i;
				});
				else if (type === 2) drive(v, at, 1, glyphs, (i, f, e) => {
					if (f & 0x8000 && list.at(-1) !== i) list.push(i);
					if (!(f & 0x2000) || i >= glyphs.length) return i;
					for (let action = more + u16(e) * 4, sum = 0, k = list.length, a = 0; !(a & 0x80000000); action += 4) {
						if (!k) {
							list.length = 0;
							break;
						}
						const g = glyphs[list[--k]!]!;
						a = u32(action);
						sum += u16(at + u32(at + 20) + (g.id + ((a << 2) >> 2)) * 2);
						if (a & 0xc0000000) {
							put(g, u16(at + u32(at + 24) + sum * 2));
							for (const gone of list.splice(k + 1)) put(glyphs[gone], GONE);
						}
					}
					return i;
				});
				else if (type === 4) for (const g of glyphs) put(g, lookup(v, at, g.id));
				else if (type === 5) {
					mark = 0;
					const add = (where: number, before: number, count: number, from: number): number => {
						if (from === GONE) return 0;
						const near = glyphs[Math.min(where, glyphs.length - 1)]!;
						glyphs.splice(where + +(!before && where < glyphs.length), 0, ...Array.from({ length: count }, (_, k) => ({ ...fresh(near.code), id: u16(more + (from + k) * 2), kind: near.kind, changed: true })));
						return count;
					};
					drive(v, at, 2, glyphs, (i, f, e) => {
						const here = i;
						i += add(mark, f & 0x400, f & 31, u16(e + 2));
						if (f & 0x8000) mark = here;
						const n = add(i, f & 0x800, (f >> 5) & 31, u16(e));
						return f & 0x4000 ? i : i + n;
					});
				}
			});
		}
	};
	/** `kerx`, or `kern` as Apple has it: the same with shorter numbers, but for one format. */
	const v = kerx ?? kern, old = !kerx, space = (glyphs: Glyph[], rtl: boolean): void => {
		const t = v!, u16 = (o: number): number => t.getUint16(o), i16 = (o: number): number => t.getInt16(o), u32 = (o: number): number => t.getUint32(o);
		// Once a part has moved glyphs up, all go along with the one to their left, unless told not to.
		let rises = false;
		const free = new Set<Glyph>(), size = old ? 2 : 4, off = (o: number): number => (old ? u16(o) : u32(o));
		for (let s = 0, o = 8; s < u32(4); s++, o += u32(o)) {
			const flags = old ? u16(o + 4) >> 8 : u32(o + 4) >>> 24, type = old ? u16(o + 4) & 255 : u32(o + 4) & 255, at = o + (old ? 8 : 12), cross = flags & 0x40;
			if (flags & 0xa0) continue;
			if (cross) rises = true;
			/** The number of pairs: from a sorted list, or by the classes of both. */
			const pair = (l: number, r: number): number => {
				if (!type) {
					for (let a = 0, b = off(at) - 1, want = l * 65536 + r; a <= b; ) {
						const m = (a + b) >> 1, p = at + size * 4 + m * 6, is = u32(p);
						if (is === want) return i16(p + 4);
						if (is < want) a = m + 1;
						else b = m - 1;
					}
					return 0;
				}
				if (type === 3) {
					const n = u16(at), lefts = at + 6 + t.getUint8(at + 2) * 2, wide = t.getUint8(at + 4);
					return l < n && r < n ? i16(at + 6 + t.getUint8(lefts + n * 2 + t.getUint8(lefts + l) * wide + t.getUint8(lefts + n + r)) * 2) : 0;
				}
				const kind = (k: number, g: number): number | undefined => {
					const c = o + off(at + size * k);
					return old ? (g >= u16(c) && g < u16(c) + u16(c + 2) ? u16(c + 4 + (g - u16(c)) * 2) : undefined) : lookup(t, c, g);
				};
				const a = kind(1, l), b = kind(2, r), to = a! + b!, place = old ? o + to : o + u32(at + 12) + to;
				return a !== undefined && b !== undefined && (!old || to >= u16(at + 6)) && place + 2 <= t.byteLength ? i16(place) : 0;
			};
			turned(glyphs, !!(flags & 0x10 && !old) !== rtl, () => {
				if (!type || type === 2 || (old && type === 3)) {
					const letters = glyphs.filter((g) => g.id !== GONE && (!old || g.kind !== 3));
					for (let i = 1; i < letters.length; i++) {
						const [a, b] = [letters[i - 1]!, letters[i]!], k = pair(a.id, b.id);
						if (!k) continue;
						if (cross) b.y = k;
						else (a.advance += k >> 1), (b.advance += k - (k >> 1)), (b.x += k - (k >> 1));
					}
				} else if (type === 1) {
					const stack: number[] = [], step = old ? 1 : Math.max(1, u32(o + 8));
					drive(t, at, old ? 0 : 1, glyphs, (i, f, e) => {
						if (f & 0x2000 && !old) stack.length = 0;
						if (f & 0x8000) stack.length < 8 ? stack.push(i) : (stack.length = 0);
						let p = old ? f & 0x3fff && at + (f & 0x3fff) : u16(e) !== GONE && at + u32(at + 16) + u16(e) * 2;
						for (let last = !p; !last && stack.length; ) {
							const g = glyphs[stack.pop()!], k = i16(p as number);
							p = (p as number) + step * 2;
							if (!g) continue;
							last = !!(k & 1);
							const by = k & ~1;
							if (!cross) (g.advance += by), (g.x += by);
							else if (by === -0x8000) free.add(g), (g.y = 0);
							else if (!free.has(g)) g.y += by;
						}
						return i;
					}, old);
				} else if (type === 4 && !old) {
					let mark: Glyph | undefined;
					const how = u32(at + 16), acts = at + (how & 0xffffff), anchor = (g: Glyph, n: number): [number, number] => {
						const to = ankr && lookup(ankr, ankr.getUint32(4), g.id), p = to === undefined ? 0 : ankr!.getUint32(8) + to!;
						return p && n < ankr!.getUint32(p) ? [ankr!.getInt16(p + 4 + n * 4), ankr!.getInt16(p + 6 + n * 4)] : [0, 0];
					};
					drive(t, at, 1, glyphs, (i, f, e) => {
						const g = glyphs[i], n = u16(e);
						if (mark && g && n !== GONE && how >>> 30) {
							const p = acts + n * (how >>> 30 === 1 ? 4 : 8), [a, b] = how >>> 30 === 1 ? [anchor(mark, u16(p)), anchor(g, u16(p + 2))] : [[i16(p), i16(p + 2)], [i16(p + 4), i16(p + 6)]];
							(g.x = a[0]! - b[0]!), (g.y = a[1]! - b[1]!), (g.on = mark), (g.sits = true);
						}
						if (f & 0x8000) mark = g;
						return i;
					});
				}
			});
		}
		if (rises) for (let i = 1; i < glyphs.length; i++) {
			const k = rtl ? glyphs.length - 1 - i : i, g = glyphs[k]!;
			if (!free.has(g) && !g.sits) g.y += glyphs[rtl ? k + 1 : k - 1]!.y;
		}
	};
	const apple = !!kerx || (!!kern && kern.getUint16(0) === 1);
	let marks = !!kerx;
	if (apple && !kerx) for (let s = 0, o = 8; s < kern!.getUint32(4); s++, o += kern!.getUint32(o)) marks ||= kern!.getUint8(o + 5) === 1;
	return { ...(morx && { change }), ...(apple && { space, marks, alone: !!kerx && !(!morx && font.table('GSUB') && font.table('GPOS')) }) };
};

/** For `shaperOf()`: follows the rules of Apple's own fonts, where they have them. */
export const appleRules: Script = { names: {}, steps: [], rules };
