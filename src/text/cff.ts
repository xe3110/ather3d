// PostScript outlines (the `CFF ` or `CFF2` table of `.otf` fonts): small programs that draw each glyph.
import type { OutlineReader } from './font.ts';
import type { Point } from './letters.ts';

/** For `parseFont()`: reads `.otf` fonts with PostScript outlines. Variable ones (`CFF2`) too. */
export const readCFF: OutlineReader = ({ table, style }) => {
	const one = table('CFF '), v = one ?? table('CFF2');
	if (!v) throw new Error('ather3d: readCFF is for fonts with a CFF or CFF2 table');
	const u8 = (o: number): number => v.getUint8(o), u16 = (o: number): number => v.getUint16(o), u32 = (o: number): number => v.getUint32(o);
	type Index = readonly [entry: (i: number) => [from: number, to: number], count: number, end: number];
	const index = (o: number): Index => {
		const count = one ? u16(o) : u32(o);
		o += one ? 2 : 4;
		if (!count) return [() => [0, 0], 0, o];
		const size = u8(o), data = o + (count + 1) * size;
		const at = (i: number): number => {
			let n = 0;
			for (let k = 0; k < size; k++) n = n * 256 + u8(o + 1 + i * size + k);
			return data + n;
		};
		return [(i) => [at(i), at(i + 1)], count, at(count)];
	};
	/** The number at `o` of a dictionary or a program, and where the next thing is. */
	const number = (o: number): [value: number, next: number] => {
		const b = u8(o);
		return b === 28 ? [v.getInt16(o + 1), o + 3] : b === 29 ? [v.getInt32(o + 1), o + 5] : b === 255 ? [v.getInt32(o + 1) / 65536, o + 5] : b < 247 ? [b - 139, o + 1] : [b < 251 ? (b - 247) * 256 + u8(o + 1) + 108 : (251 - b) * 256 - u8(o + 1) - 108, o + 2];
	};
	const dict = ([o, end]: readonly [number, number]): Map<number, number[]> => {
		const out = new Map<number, number[]>();
		for (let args: number[] = []; o < end; ) {
			const b = u8(o);
			if (b < 25) out.set(b === 12 ? 1200 + u8(++o) : b, args), (args = []), o++;
			else if (b === 30) {
				// A real number, in half bytes up to an `f`: none is needed here.
				while ((u8(++o) & 15) !== 15);
				args.push(0), o++;
			} else {
				const [n, next] = number(o);
				args.push(n), (o = next);
			}
		}
		return out;
	};
	const start = u8(2), tops = one && index(index(start)[2]), end = start + u16(3), global = index(tops ? index(tops[2])[2] : end), top = dict(tops ? tops[0](0) : [start, end]), programs = index(top.get(17)![0]!);
	/** The routines of a private dictionary, given by the one that holds it. */
	const local = (holder: Map<number, number[]>): Index | undefined => {
		const [size, at] = holder.get(18) ?? [0, 0], mine = size ? dict([at!, at! + size]) : undefined, own = mine?.get(19);
		sets.push(mine?.get(22)?.[0] ?? 0);
		return own && index(at! + own[0]!);
	};
	const sets: number[] = [], parts = top.has(1236) ? index(top.get(1236)![0]!) : undefined, locals = parts ? Array.from({ length: parts[1] }, (_, i) => local(dict(parts[0](i)))) : [local(top)], select = top.get(1237)?.[0];
	const part = (glyph: number): number => {
		if (!select) return 0;
		if (!u8(select)) return u8(select + 1 + glyph);
		if (u8(select) > 3) {
			let o = select + 5;
			while (u32(o + 6) <= glyph) o += 6;
			return u16(o + 4);
		}
		let o = select + 3;
		while (u16(o + 3) <= glyph) o += 3;
		return u8(o + 2);
	};
	/** In how many places a variable font says how its numbers change, for each kind of set of them. */
	const store = top.get(24)?.[0], regions = store === undefined ? [] : Array.from({ length: u16(store + 8) }, (_, i) => u16(store + 2 + u32(store + 10 + i * 4) + 4));
	return (glyph, steps) => {
		const out: Point[][] = [], stack: number[] = [], routines = locals[part(glyph)];
		let x = 0, y = 0, hints = 0, set = sets[part(glyph)] ?? 0;
		const line = (dx: number, dy: number): void => void out.at(-1)?.push([(x += dx), (y += dy)]);
		const curve = (a: number, b: number, c: number, d: number, e: number, f: number): void => {
			const p = [x, y], q = [x + a, y + b], r = [q[0]! + c, q[1]! + d], s = [r[0]! + e, r[1]! + f];
			for (let i = 1; i <= steps; i++) {
				const t = i / steps, u = 1 - t;
				[x, y] = [0, 1].map((k) => u * u * u * p[k]! + 3 * u * u * t * q[k]! + 3 * u * t * t * r[k]! + t * t * t * s[k]!) as Point;
				line(0, 0);
			}
		};
		/** Curves that start and end along an axis in turn, the last one free. */
		const turns = (across: boolean, a: number[]): void => {
			for (let i = 0; i + 4 <= a.length; i += 4, across = !across) {
				const last = a.length - i === 5 ? a[i + 4]! : 0, [p, q, r, s] = a.slice(i) as [number, number, number, number];
				across ? curve(p, 0, q, r, last, s) : curve(0, p, q, r, s, last);
			}
		};
		const run = ([o, end]: readonly [number, number], deep: number): boolean => {
			while (o < end) {
				const b = u8(o);
				if (b > 31 || b === 28) {
					const [n, next] = number(o);
					stack.push(n), (o = next);
					continue;
				}
				o++;
				if (b === 10 || b === 29) {
					const from = b === 10 ? routines : global, n = from?.[1] ?? 0;
					if (from && deep < 10 && run(from[0](stack.pop()! + (n < 1240 ? 107 : n < 33900 ? 1131 : 32768)), deep + 1)) return true;
					continue;
				}
				if (b === 11) return false;
				if (b === 15) set = stack.pop()!;
				if (b === 16) {
					// Numbers, and how each changes.
					const n = stack.pop()!, k = regions[set]!, by = stack.splice(stack.length - n * k), scales = style?.scales(v, store! + 2, set);
					scales?.forEach((s, j) => { for (let i = 0; s && i < n; i++) stack[stack.length - n + i]! += by[i * k + j]! * s; });
				}
				if (b === 15 || b === 16) continue;
				const a = stack.splice(0), n = a.length;
				if (b === 14) return true;
				if (b === 21 || b === 22 || b === 4) {
					// A width may come before the first of these.
					out.push([]);
					line(b === 4 ? 0 : a[n - (b === 21 ? 2 : 1)]!, b === 22 ? 0 : a[n - 1]!);
				} else if ([1, 3, 18, 23, 19, 20].includes(b)) {
					hints += n >> 1;
					if (b === 19 || b === 20) o += (hints + 7) >> 3;
				} else if (b === 5 || b === 25) {
					const lines = b === 5 ? n : n - 6;
					for (let i = 0; i < lines; i += 2) line(a[i]!, a[i + 1]!);
					if (b === 25) curve(...(a.slice(-6) as Parameters<typeof curve>));
				} else if (b === 6 || b === 7) a.forEach((d, i) => ((i ^ b) & 1 ? line(0, d) : line(d, 0)));
				else if (b === 8 || b === 24) {
					for (let i = 0; i + 6 <= n; i += 6) curve(...(a.slice(i, i + 6) as Parameters<typeof curve>));
					if (b === 24) line(a[n - 2]!, a[n - 1]!);
				} else if (b === 26 || b === 27) {
					let off = n & 1 ? a.shift()! : 0;
					for (let i = 0; i + 4 <= a.length; i += 4, off = 0) b === 26 ? curve(off, a[i]!, a[i + 1]!, a[i + 2]!, 0, a[i + 3]!) : curve(a[i]!, off, a[i + 1]!, a[i + 2]!, a[i + 3]!, 0);
				} else if (b === 30 || b === 31) turns(b === 31, a);
				else if (b === 12) {
					// The four kinds of flex: two curves that nearly make a line.
					const kind = u8(o++), [c, d, e, f, g, h, i, j, k] = a as [number, number, number, number, number, number, number, number, number];
					if (kind === 34) curve(c, 0, d, e, f, 0), curve(g, 0, h, -e, i, 0);
					else if (kind === 35) curve(c, d, e, f, g, h), curve(i, j, k, a[9]!, a[10]!, a[11]!);
					else if (kind === 36) curve(c, d, e, f, g, 0), curve(h, 0, i, j, k, -(d + f + j));
					else if (kind === 37) {
						const dx = c + e + g + i + k, dy = d + f + h + j + a[9]!, flat = Math.abs(dx) > Math.abs(dy);
						curve(c, d, e, f, g, h), curve(i, j, k, a[9]!, flat ? a[10]! : -dx, flat ? -dy : a[10]!);
					}
				}
			}
			return false;
		};
		if (glyph < programs[1]) run(programs[0](glyph), 0);
		// Outlines close by themselves: a last point on the first is one too many.
		return out.map((c) => (c.length > 1 && Math.hypot(c[0]![0] - c.at(-1)![0], c[0]![1] - c.at(-1)![1]) < 1e-6 ? c.slice(0, -1) : c));
	};
};
