// Variable fonts: how their letters, spacing and rules change between the styles they hold.
import type { Font } from './font.ts';

/** What a variable font changes at one style. */
export interface Style {
	/** Moves the points of a TrueType glyph, or its parts when `ends` (the last point of each outline) is left out. */
	move(glyph: number, xs: number[], ys: number[], ends?: readonly number[]): void;
	/** How much wider a glyph is. */
	wider(glyph: number): number;
	/** How far toward each of its changes a set of them goes, in the store at `o` of a table. */
	scales(v: DataView, o: number, set: number): number[];
	/** What the device table at `o` adds to a place. */
	nudge(v: DataView, o: number): number;
	/** The features of `GSUB` or `GPOS` that others take the place of: where those are. */
	swaps(v: DataView): Map<number, number>;
}

/** For `parseFont()`: the style a variable font is read at, by its axes: `atStyle({ wght: 700, wdth: 80 })`. Others stay as they are by default. */
export const atStyle = (axes: Readonly<Record<string, number>>) => ({ table }: Pick<Font, 'table'>): Style => {
	const fvar = table('fvar'), avar = table('avar'), gvar = table('gvar'), hvar = table('HVAR'), gdef = table('GDEF');
	const f2 = (v: DataView, o: number): number => v.getInt16(o) / 16384, at: number[] = [];
	for (let i = 0, map = 8; fvar && i < fvar.getUint16(8); i++) {
		const o = fvar.getUint16(4) + i * fvar.getUint16(10), [min, def, max] = [4, 8, 12].map((k) => fvar.getInt32(o + k) / 65536) as [number, number, number];
		const want = Math.min(max, Math.max(min, axes[String.fromCharCode(...[0, 1, 2, 3].map((k) => fvar.getUint8(o + k)))] ?? def));
		let n = want < def ? (want - def) / (def - min) : want > def ? (want - def) / (max - def) : 0;
		if (avar) {
			// Its own steps from one style to the next.
			const count = avar.getUint16(map), step = (k: number): [number, number] => [f2(avar, map + 2 + k * 4), f2(avar, map + 4 + k * 4)];
			for (let k = 1; k < count; k++) {
				const [a, b] = step(k - 1), [c, d] = step(k);
				if (n < a || n > c || a === c) continue;
				n = b + ((d - b) * (n - a)) / (c - a);
				break;
			}
			map += 2 + count * 4;
		}
		at.push(Math.round(n * 16384) / 16384);
	}
	/** How far into the space from `from` over `peak` to `to` the style is, on all axes together. */
	const reach = (spans: (axis: number) => readonly [from: number, peak: number, to: number]): number => at.reduce((all, x, i) => {
		const [from, peak, to] = spans(i);
		if (!peak || x === peak || from > peak || peak > to || (from < 0 && to > 0)) return all;
		return x <= from || x >= to ? 0 : all * (x < peak ? (x - from) / (peak - from) : (to - x) / (to - peak));
	}, 1);
	const scales: Style['scales'] = (v, o, set) => {
		const regions = o + v.getUint32(o + 2), data = o + v.getUint32(o + 8 + set * 4);
		return Array.from({ length: v.getUint16(data + 4) }, (_, i) => {
			const r = regions + 4 + v.getUint16(data + 6 + i * 2) * at.length * 6;
			return reach((axis) => [f2(v, r + axis * 6), f2(v, r + axis * 6 + 2), f2(v, r + axis * 6 + 4)]);
		});
	};
	const change = (v: DataView, o: number, set: number, item: number): number => {
		if (set >= v.getUint16(o + 6)) return 0;
		const data = o + v.getUint32(o + 8 + set * 4), words = v.getUint16(data + 2), long = words >> 15, wide = words & 0x7fff, parts = scales(v, o, set);
		if (item >= v.getUint16(data)) return 0;
		let p = data + 6 + parts.length * 2 + item * (parts.length + wide) * (1 + long);
		return parts.reduce((sum, s, i) => {
			const size = (i < wide ? 2 : 1) << long, d = size === 4 ? v.getInt32(p) : size === 2 ? v.getInt16(p) : v.getInt8(p);
			p += size;
			return sum + d * s;
		}, 0);
	};
	/** What a TrueType glyph's points move by, the last four of them its edges. Those that aren't named are left empty. */
	const moves = (glyph: number, count: number, put: (scale: number, xs: (number | undefined)[], ys: (number | undefined)[]) => void): void => {
		const v = gvar!, long = v.getUint16(14) & 1, spot = (k: number): number => v.getUint32(16) + (long ? v.getUint32(20 + k * 4) : v.getUint16(20 + k * 2) * 2), start = spot(glyph);
		if (glyph >= v.getUint16(12) || spot(glyph + 1) === start) return;
		let p = start + v.getUint16(start + 2), head = start + 4;
		const u8 = (): number => v.getUint8(p++);
		const points = (): number[] | undefined => {
			let n = u8(), last = 0;
			if (n & 128) n = ((n & 127) << 8) | u8();
			if (!n) return undefined;
			const out: number[] = [];
			while (out.length < n) for (let c = u8(), k = c & 127; k >= 0; k--) out.push((last += c & 128 ? (u8() << 8) | u8() : u8()));
			return out;
		};
		const deltas = (n: number): number[] => {
			const out: number[] = [];
			while (out.length < n) for (let c = u8(), k = c & 63; k >= 0; k--) out.push(c & 128 ? 0 : c & 64 ? ((u8() << 24) >> 16) | u8() : (u8() << 24) >> 24);
			return out;
		};
		const tuples = v.getUint16(start), shared = tuples & 0x8000 ? points() : undefined;
		for (let i = 0; i < (tuples & 0xfff); i++) {
			const flags = v.getUint16(head + 2), end = p + v.getUint16(head), peak = flags & 0x8000 ? head + 4 : v.getUint32(8) + (flags & 0xfff) * at.length * 2, span = head + 4 + (flags & 0x8000 ? at.length * 2 : 0);
			const scale = reach((axis) => {
				const top = f2(v, peak + axis * 2);
				return flags & 0x4000 ? [f2(v, span + axis * 2), top, f2(v, span + (axis + at.length) * 2)] : [Math.min(0, top), top, Math.max(0, top)];
			});
			head = span + (flags & 0x4000 ? at.length * 4 : 0);
			if (scale) {
				const which = flags & 0x2000 ? points() : shared, n = which?.length ?? count, spread = (d: number[]): (number | undefined)[] => {
					if (!which) return d;
					const out: (number | undefined)[] = Array(count).fill(undefined);
					which.forEach((k, j) => { if (k < count) out[k] = (out[k] ?? 0) + d[j]!; });
					return out;
				};
				put(scale, spread(deltas(n)), spread(deltas(n)));
			}
			p = end;
		}
	};
	return {
		scales,
		move(glyph, xs, ys, ends) {
			const n = xs.length, [ox, oy] = [[...xs], [...ys]];
			let left = 0;
			if (gvar) moves(glyph, n + 4, (scale, dx, dy) => {
				left += (dx[n] ?? 0) * scale;
				for (const [d, was, now] of [[dx, ox, xs], [dy, oy, ys]] as const) {
					// Points left out go along with the named ones before and after them on their outline.
					ends?.forEach((end, c) => {
						const first = c ? ends[c - 1]! + 1 : 0, named: number[] = [];
						for (let k = first; k <= end; k++) if (d[k] !== undefined) named.push(k);
						if (!named.length) return;
						for (let k = first, j = 0; k <= end; k++) {
							if (k === named[j]) {
								j++;
								continue;
							}
							let [a, b] = [named[(j || named.length) - 1]!, named[j % named.length]!];
							if (was[a]! > was[b]!) [a, b] = [b, a];
							const x = was[k]!, [xa, xb, da, db] = [was[a]!, was[b]!, d[a]!, d[b]!];
							now[k]! += scale * (xa === xb ? (da === db ? da : 0) : x <= xa ? da : x >= xb ? db : da + ((x - xa) / (xb - xa)) * (db - da));
						}
					});
					for (let k = 0; k < n; k++) now[k]! += (d[k] ?? 0) * scale;
				}
			});
			if (ends) for (let k = 0; k < n; k++) xs[k]! -= left;
		},
		wider(glyph) {
			if (hvar) {
				const map = hvar.getUint32(8), store = hvar.getUint32(4);
				if (!map) return change(hvar, store, 0, glyph);
				const big = hvar.getUint8(map), form = hvar.getUint8(map + 1), count = big ? hvar.getUint32(map + 2) : hvar.getUint16(map + 2), size = ((form >> 4) & 3) + 1, low = (form & 15) + 1;
				let n = 0;
				for (let k = 0; k < size; k++) n = n * 256 + hvar.getUint8(map + (big ? 6 : 4) + Math.min(glyph, count - 1) * size + k);
				return change(hvar, store, Math.floor(n / 2 ** low), n % 2 ** low);
			}
			// Told by the glyph's edges, whose numbers come after its points'.
			const head = table('head')!, places = table('loca'), glyf = table('glyf');
			if (!gvar || !places || !glyf) return 0;
			const long = head.getUint16(50), [from, to] = [0, 1].map((k) => (long ? places.getUint32((glyph + k) * 4) : places.getUint16((glyph + k) * 2) * 2)) as [number, number];
			let n = 0, sum = 0;
			if (from !== to) {
				const outlines = glyf.getInt16(from);
				if (outlines > 0) n = glyf.getUint16(from + 8 + outlines * 2) + 1;
				else for (let o = from + 10, flags = 32; flags & 32; n++) (flags = glyf.getUint16(o)), (o += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0));
			}
			moves(glyph, n + 4, (scale, dx) => void (sum += ((dx[n + 1] ?? 0) - (dx[n] ?? 0)) * scale));
			return sum;
		},
		nudge: (v, o) => (gdef && gdef.getUint16(2) > 2 && gdef.getUint32(14) && v.getUint16(o + 4) === 0x8000 ? change(gdef, gdef.getUint32(14), v.getUint16(o), v.getUint16(o + 2)) : 0),
		swaps(v) {
			const o = v.getUint16(2) ? v.getUint32(10) : 0, out = new Map<number, number>();
			for (let i = 0; o && i < v.getUint32(o + 4); i++) {
				const when = o + v.getUint32(o + 8 + i * 8), then = o + v.getUint32(o + 12 + i * 8);
				if (!Array.from({ length: v.getUint16(when) }, (_, k) => when + v.getUint32(when + 2 + k * 4)).every((c) => { const x = at[v.getUint16(c + 2)] ?? 0; return v.getUint16(c) === 1 && x >= f2(v, c + 4) && x <= f2(v, c + 6); })) continue;
				for (let k = 0; k < v.getUint16(then + 4); k++) out.set(v.getUint16(then + 6 + k * 6), then + v.getUint32(then + 8 + k * 6));
				break;
			}
			return out;
		},
	};
};
