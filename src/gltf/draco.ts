// Reads Draco-compressed geometry (KHR_draco_mesh_compression, bitstream 2.2): Edgebreaker and sequential meshes, and
// point clouds, sequential or in a k-d tree. The loader imports this file the first time a model has Draco data and no
// `decodeDraco` option was given. Written from the Draco bitstream specification
// (https://google.github.io/draco/spec/).
import type { DracoAttributeRequest, DracoMeshData } from './index.ts';

type Ints = Int32Array | Uint32Array;
type Decode = (data: Uint8Array, attributes: Readonly<Record<string, DracoAttributeRequest>>) => DracoMeshData;

/**
 * Makes the decoder. Everything it needs is inside: `createDracoDecoder()` also runs this function's source text in
 * Web Workers.
 */
export function dracoDecoder(): Decode {
	const fail = (why = 'the data is damaged'): never => {
		throw new Error(`ather3d/gltf: Draco: ${why}`);
	};
	const next = (c: number): number => (c < 0 ? c : c % 3 === 2 ? c - 2 : c + 1);
	const prev = (c: number): number => (c < 0 ? c : c % 3 ? c - 1 : c + 2);
	const { abs, trunc } = Math;
	/** `a / b` of integers below 2^53, rounded toward zero. */
	const div = (a: number, b: number): number => (a - (a % b)) / b;
	const ARRAYS = [, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, , , Float32Array, Float64Array, Uint8Array] as const;

	/** Triangle corners: each one's vertex and the corner across its opposite edge (-1: none). */
	interface Table {
		readonly vertex: Int32Array;
		opposite(c: number): number;
		/** Each vertex's left-most corner (-1: the vertex isn't used). */
		readonly left: number[];
	}
	const swingLeft = (t: Table, c: number): number => next(t.opposite(next(c)));
	const swingRight = (t: Table, c: number): number => prev(t.opposite(prev(c)));

	/** The order a decoder's values come in: each entry's point and corner, and each vertex's entry. */
	interface Order {
		readonly points: number[];
		readonly corners: number[];
		readonly entry: Int32Array;
		readonly table?: Table;
	}
	interface Attribute {
		readonly type: number;
		readonly dataType: number;
		readonly size: number;
		readonly id: number;
		kind: number;
		/** Integer values, `parts` an entry. */
		ints: Int32Array;
		parts: number;
		/** Each point's entry. */
		map: Int32Array;
		values: ArrayLike<number>;
	}

	return (data, wanted) => {
		const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
		let at = 0;
		const u8 = (): number => (at < data.length ? data[at++]! : fail());
		const skip = (n: number): number => {
			at += n;
			if (at > data.length) fail();
			return at - n;
		};
		const i32 = (): number => view.getInt32(skip(4), true);
		const f32 = (): number => view.getFloat32(skip(4), true);
		const varint = (): number => {
			let v = 0;
			for (let k = 1, b = 128; b & 128; k *= 128) (b = u8()), (v += (b & 127) * k);
			return v;
		};
		/** Reads bits, lowest first, from byte `from`. */
		const bits = (from: number): { read(n: number): number; end(): number } => {
			let p = from * 8;
			return {
				read(n) {
					let v = 0;
					for (let i = 0; i < n; i++, p++) v |= ((data[p >> 3]! >> (p & 7)) & 1) << i;
					return v >>> 0;
				},
				end: () => (p + 7) >> 3,
			};
		};

		/** An rANS stream's start: its state (over `base`) and the end of the bytes still to read. */
		const ransStart = (size: number, base: number): [state: number, pos: number, start: number] => {
			const start = skip(size), end = start + size;
			if (!size) fail();
			const n = data[end - 1]! >> 6;
			let s = data[end - 1]! & 63;
			if (n >= size) fail();
			for (let i = 0; i < n; i++) s = s * 256 + data[end - 2 - i]!;
			return [s + base, end - 1 - n, start];
		};
		/** A stream of bits with one probability. */
		const bitStream = (): (() => boolean) => {
			const p = 256 - u8();
			let [s, pos, start] = ransStart(varint(), 4096);
			return () => {
				if (s < 4096 && pos > start) s = s * 256 + data[--pos]!;
				const q = (s >> 8) * p, r = s & 255;
				if (r < p) return (s = q + r), true;
				s -= q + p;
				return false;
			};
		};
		/** A stream of symbols with a table of probabilities, for symbols of `width` bits. */
		const symbolStream = (width: number): (() => number) => {
			const bitsUsed = Math.min(20, Math.max(12, (3 * width) >> 1));
			const size = 1 << bitsUsed;
			const n = varint();
			const prob: number[] = [], start: number[] = [];
			const symbol = new Uint32Array(size);
			let sum = 0;
			for (let i = 0; i < n; i++) {
				const b = u8();
				let p = b >> 2;
				if ((b & 3) === 3) {
					for (let j = 0; j < p; j++) prob[i] = start[i++] = 0;
					p = 0;
				} else for (let j = 0; j < (b & 3); j++) p += u8() * 2 ** (8 * j + 6);
				prob[i] = p;
				start[i] = sum;
				if (sum + p > size) fail();
				symbol.fill(i, sum, (sum += p));
			}
			if (sum !== size) fail();
			let [s, pos, first] = ransStart(varint(), size * 4);
			return () => {
				while (s < size * 4 && pos > first) s = s * 256 + data[--pos]!;
				const r = s & (size - 1), v = symbol[r]!;
				s = (s >>> bitsUsed) * prob[v]! + r - start[v]!;
				return v;
			};
		};
		const symbols = (count: number, parts: number): Int32Array => {
			const out = new Int32Array(count);
			if (!count) return out;
			if (u8()) {
				const width = u8();
				if (!width || width > 18) fail();
				const read = symbolStream(width);
				for (let i = 0; i < count; i++) out[i] = read();
			} else {
				const read = symbolStream(5);
				const b = bits(at);
				for (let i = 0; i < count; ) {
					const width = read();
					for (let j = 0; j < parts; j++) out[i++] = b.read(width);
				}
				skip(b.end() - at);
			}
			return out;
		};

		if (String.fromCharCode(...data.subarray(0, 5)) !== 'DRACO') fail('not Draco data');
		skip(5);
		const major = u8(), minor = u8();
		if (major !== 2 || minor < 2) fail(`bitstream version ${major}.${minor} is not supported (2.2 is)`);
		const mesh = u8() === 1, method = u8();
		const flags = u8() | (u8() << 8);
		if (flags & 0x8000) {
			const element = (): void => {
				for (let n = varint(); n--; ) skip(u8()), skip(varint());
				for (let n = varint(); n--; ) skip(u8()), element();
			};
			for (let n = varint(); n--; ) varint(), element();
			element();
		}

		let points = 0;
		let faces: Ints | undefined;
		/** Reads what precedes each attribute decoder's data and returns the order its values come in. */
		let orderOf = (): (() => Order) => () => ({ points: Array.from({ length: points }, (_, i) => i), corners: [], entry: new Int32Array(0) });

		if (!mesh) {
			if (method && minor < 3) fail(`k-d trees of bitstream version ${major}.${minor} are not supported (2.3 is)`);
			points = i32();
		} else if (!method) {
			const count = varint() * 3;
			points = varint();
			if (u8()) {
				faces = new Uint32Array(count);
				for (let i = 0; i < count; i++) faces[i] = points < 256 ? u8() : points < 65536 ? u8() | (u8() << 8) : points < 1 << 21 ? varint() : i32();
			} else {
				faces = symbols(count, 1);
				let last = 0;
				for (let i = 0; i < count; i++) faces[i] = last += faces[i]! & 1 ? -(faces[i]! >>> 1) : faces[i]! >>> 1;
			}
		} else [faces, points, orderOf] = edgebreaker();

		/** The connectivity of an Edgebreaker mesh: its faces, how many points they use, and `orderOf`. */
		function edgebreaker(): [Int32Array, number, typeof orderOf] {
			const traversal = u8();
			const encoded = varint(), faceCount = varint(), seams = u8(), symbolCount = varint(), splitCount = varint();
			if (faceCount < symbolCount || faceCount > symbolCount * 2 || encoded > faceCount * 3 || splitCount > symbolCount || (traversal && traversal !== 2)) fail();
			const splits: Array<{ source: number; split: number; right: number }> = [];
			for (let n = varint(), source = 0; n--; ) splits.push({ source: (source += varint()), split: source - varint(), right: 0 });
			const sides = bits(at);
			for (const s of splits) s.right = sides.read(1);
			skip(sides.end() - at);

			const corners = faceCount * 3;
			const vertex = new Int32Array(corners).fill(-1), opp = new Int32Array(corners).fill(-1);
			const left: number[] = [];
			const table: Table = { vertex, left, opposite: (c) => (c < 0 ? -1 : opp[c]!) };
			const maxVertices = encoded + splitCount;

			let ops: ReturnType<typeof bits> | undefined;
			if (!traversal) ops = bits(skip(varint()));
			const startFace = bitStream();
			const seamStreams = Array.from({ length: seams }, bitStream);
			// Valence traversal: the symbols, by the valence of the vertex they are about.
			const contexts: Int32Array[] = [], left_: number[] = [];
			const valence: number[] = new Array(maxVertices).fill(0);
			let context = -1, last = 7;
			if (traversal) for (let i = 0; i < 6; i++) contexts[i] = symbols((left_[i] = varint()), 1);
			const nextSymbol = (): number => {
				if (ops) return ops.read(1) ? 1 | (ops.read(2) << 1) : 0;
				if (context < 0) return (last = 7);
				if (--left_[context]! < 0) fail();
				return (last = [0, 1, 3, 5, 7][contexts[context]![left_[context]!]!] ?? fail());
			};
			const reached = (c: number): void => {
				if (ops) return;
				const n = vertex[next(c)]!, p = vertex[prev(c)]!;
				if (last > 1) valence[vertex[c]!]! += last === 7 ? 2 : 1;
				valence[n]! += last === 3 || last === 7 ? 2 : 1;
				valence[p]! += last >= 5 ? 2 : 1;
				context = Math.min(7, Math.max(2, valence[n]!)) - 2;
			};
			const join = (a: number, b: number): void => {
				if (a < 0 || b < 0 || a === b || opp[a]! >= 0 || opp[b]! >= 0) fail();
				opp[a] = b;
				opp[b] = a;
			};

			const hole: boolean[] = new Array(maxVertices).fill(true);
			const stack: number[] = [];
			const splitCorners = new Map<number, number>();
			const unused: number[] = [];
			let f = 0;
			for (let id = 0; id < symbolCount; id++) {
				const symbol = nextSymbol();
				const c = f++ * 3;
				const b = stack[stack.length - 1] ?? -1;
				if (b < 0 && symbol !== 7) fail();
				if (symbol === 0) {
					// A face that closes the fan around x.
					const x = vertex[next(b)]!;
					const o = next(left[x]!);
					join(b, c + 1);
					join(o, c + 2);
					const p = vertex[prev(b)]!;
					vertex[c] = x;
					vertex[c + 1] = vertex[next(o)]!;
					vertex[c + 2] = p;
					left[p] = c + 2;
					hole[x] = false;
					stack[stack.length - 1] = c;
				} else if (symbol === 1) {
					// A face that joins two active edges, and with them two vertices.
					stack.pop();
					const from = splitCorners.get(id);
					if (from !== undefined) stack.push(from);
					const a = stack[stack.length - 1] ?? fail();
					join(a, c + 2);
					join(b, c + 1);
					const p = vertex[prev(a)]!, q = vertex[prev(b)]!;
					vertex[c] = p;
					vertex[c + 1] = vertex[next(a)]!;
					vertex[c + 2] = q;
					left[q] = c + 2;
					const n = vertex[next(b)]!;
					valence[p]! += valence[n]!;
					left[p] = left[n]!;
					const first = next(b);
					for (let k = first; k >= 0; ) {
						vertex[k] = p;
						k = swingLeft(table, k);
						if (k === first) fail();
					}
					left[n] = -1;
					if (!seams) unused.push(n);
					stack[stack.length - 1] = c;
				} else {
					if (symbol === 7) {
						for (let k = 0; k < 3; k++) (vertex[c + k] = left.length), left.push(c + k);
						stack.push(c);
					} else {
						// A face with one new vertex, right or left of the active edge.
						const [o, l, r] = symbol === 5 ? [c + 2, c + 1, c] : [c + 1, c, c + 2];
						join(o!, b);
						vertex[o!] = left.length;
						left.push(o!);
						const p = vertex[prev(b)]!;
						vertex[r!] = p;
						left[p] = r!;
						vertex[l!] = vertex[next(b)]!;
						stack[stack.length - 1] = c;
					}
				}
				if (left.length > maxVertices) fail();
				const top = stack[stack.length - 1]!;
				reached(top);
				if (symbol > 1)
					for (let s; (s = splits[splits.length - 1]) && s.source >= symbolCount - id - 1; splits.pop()) {
						if (s.source > symbolCount - id - 1) fail();
						splitCorners.set(symbolCount - s.split - 1, s.right ? next(top) : prev(top));
					}
			}
			// The faces the traversal started from.
			while (stack.length) {
				const a = stack.pop()!;
				if (!startFace()) continue;
				if (f >= faceCount) fail();
				const c = f++ * 3;
				const n = vertex[next(a)]!;
				const b = next(left[n]!);
				const x = vertex[next(b)]!;
				const d = next(left[x]!);
				join(c, a);
				join(c + 1, b);
				join(c + 2, d);
				vertex[c] = x;
				vertex[c + 1] = vertex[next(d)]!;
				vertex[c + 2] = n;
				for (let k = 0; k < 3; k++) hole[vertex[c + k]!] = false;
			}
			if (f !== faceCount) fail();
			let used = left.length;
			for (const v of unused) {
				while (used && left[used - 1]! < 0) used--;
				const from = used - 1;
				if (from < v) continue;
				const first = left[from]!;
				for (let k = first, right = false; k >= 0; ) {
					vertex[k] = v;
					k = right ? swingRight(table, k) : swingLeft(table, k);
					if (k === first) break;
					if (k < 0 && !right) (right = true), (k = swingRight(table, first));
				}
				left[v] = first;
				left[from] = -1;
				used--;
			}

			// Seams: the edges where an attribute's values differ, so each has its own vertices.
			const seamAt = seamStreams.map(() => new Uint8Array(corners));
			if (seams)
				for (let c = 0; c < corners; c++) {
					// A face's corners are visited in order: 0, 1, 2.
					const o = opp[c]!;
					if (o >= 0 && trunc(o / 3) < trunc(c / 3)) continue;
					seamStreams.forEach((s, i) => {
						if (o < 0 || s()) (seamAt[i]![c] = 1), o >= 0 && (seamAt[i]![o] = 1);
					});
				}
			const tables = seamAt.map((seam): Table & { readonly onSeam: Uint8Array } => {
				const own = new Int32Array(corners).fill(-1);
				const ownLeft: number[] = [];
				const onSeam = new Uint8Array(left.length);
				for (let c = 0; c < corners; c++) if (seam[c]) onSeam[vertex[next(c)]!] = onSeam[vertex[prev(c)]!] = 1;
				const t = { vertex: own, left: ownLeft, onSeam, opposite: (c: number) => (c < 0 || seam[c] ? -1 : opp[c]!) };
				for (let v = 0; v < left.length; v++) {
					const c = left[v]!;
					if (c < 0) continue;
					let first = c;
					if (onSeam[v])
						for (let k = swingLeft(t, c); k >= 0; k = swingLeft(t, k)) {
							first = k;
							if (k === c) fail();
						}
					ownLeft.push(first);
					own[first] = ownLeft.length - 1;
					for (let k = swingRight(table, first); k >= 0 && k !== first; k = swingRight(table, k)) {
						if (seam[next(k)]) ownLeft.push(k);
						own[k] = ownLeft.length - 1;
					}
				}
				return t;
			});

			// Points: a vertex, once per different set of attribute values around it.
			let pointOf = vertex, count = used;
			if (seams) {
				pointOf = new Int32Array(corners);
				count = 0;
				for (let v = 0; v < left.length; v++) {
					let c = left[v]!;
					if (c < 0) continue;
					if (!hole[v])
						for (const t of tables) {
							if (!t.onSeam[v]) continue;
							let k = swingRight(table, c);
							while (k !== c && k >= 0 && t.vertex[k] === t.vertex[c]) k = swingRight(table, k);
							if (k < 0) fail();
							if (k !== c) {
								c = k;
								break;
							}
						}
					pointOf[c] = count++;
					for (let k = swingRight(table, c), p = c; k >= 0 && k !== c; p = k, k = swingRight(table, k))
						pointOf[k] = tables.some((t) => t.vertex[k] !== t.vertex[p]) ? count++ : pointOf[p]!;
				}
			}

			return [
				pointOf,
				count,
				() => {
					const which = (u8() << 24) >> 24, perCorner = u8(), byDegree = u8();
					if (which >= seams || (perCorner && which < 0)) fail();
					const t = perCorner ? tables[which]! : table;
					return () => (byDegree ? degreeOrder : depthOrder)(t, pointOf);
				},
			];
		}

		/** Visits every vertex of `t` from face to face; `walk(corner, visit, seen)` does one connected part. */
		function traverse(t: Table, pointOf: Int32Array, walk: (c: number, visit: (c: number) => boolean, seen: (c: number) => boolean, enter: (c: number) => void) => void): Order {
			const order: Order = { points: [], corners: [], entry: new Int32Array(t.left.length).fill(-1), table: t };
			const faceSeen = new Uint8Array(t.vertex.length / 3);
			const visit = (c: number): boolean => {
				const v = t.vertex[c]!;
				if (order.entry[v]! >= 0) return false;
				order.entry[v] = order.points.length;
				order.points.push(pointOf[c]!);
				order.corners.push(c);
				return true;
			};
			const seen = (c: number): boolean => c < 0 || !!faceSeen[trunc(c / 3)];
			for (let c = 0; c < t.vertex.length; c += 3) {
				if (seen(c)) continue;
				visit(c + 1);
				visit(c + 2);
				walk(c, visit, seen, (k) => (faceSeen[trunc(k / 3)] = 1));
			}
			return order;
		}
		const depthOrder = (t: Table, pointOf: Int32Array): Order =>
			traverse(t, pointOf, (start, visit, seen, enter) => {
				const stack = [start];
				while (stack.length) {
					let c = stack.pop()!;
					while (!seen(c)) {
						enter(c);
						const right = t.opposite(next(c));
						if (visit(c) && swingLeft(t, t.left[t.vertex[c]!]!) >= 0) {
							c = right;
							continue;
						}
						const l = t.opposite(prev(c));
						if (seen(right)) c = l;
						else {
							if (!seen(l)) stack.push(l);
							c = right;
						}
					}
				}
			});
		const degreeOrder = (t: Table, pointOf: Int32Array): Order => {
			const degree = new Int32Array(t.left.length);
			const known = new Uint8Array(t.left.length);
			return traverse(t, pointOf, (start, visit_, seen, enter) => {
				const visit = (c: number): void => void (visit_(c), (known[t.vertex[c]!] = 1));
				const stacks: number[][] = [[start], [], []];
				let best = 0;
				const priority = (c: number): number => (known[t.vertex[c]!] ? 0 : ++degree[t.vertex[c]!]! > 1 ? 1 : 2);
				const add = (c: number, p: number): void => {
					stacks[p]!.push(c);
					best = Math.min(best, p);
				};
				for (let k = 0; k < 3; k++) visit(start + ((k + 1) % 3));
				for (;;) {
					while (best < 3 && !stacks[best]!.length) best++;
					if (best > 2) return;
					let c = stacks[best]!.pop()!;
					if (seen(c)) continue;
					for (;;) {
						enter(c);
						visit(c);
						const r = t.opposite(next(c)), l = t.opposite(prev(c));
						const rightSeen = seen(r);
						if (!seen(l)) {
							const p = priority(l);
							if (rightSeen && p <= best) {
								c = l;
								continue;
							}
							add(l, p);
						}
						if (rightSeen) break;
						const p = priority(r);
						if (p > best) {
							add(r, p);
							break;
						}
						c = r;
					}
				}
			});
		};

		// ---- Attributes ----

		/** Adds the corrections in `out` to what the data's prediction scheme says each value should be. */
		const predict = (scheme: number, transform: number, order: Order, out: Int32Array, parts: number, position?: Attribute): void => {
			const { table: t, corners, entry } = order;
			const count = out.length / parts;
			const mesh = t && scheme > 0 ? t : undefined;
			if (scheme > 6 || scheme === 3) fail(`prediction scheme ${scheme} is not supported`);
			if (mesh && scheme > 4 && !position) fail();
			// What comes before the transform's own values.
			const crease: Array<{ read: () => boolean; left: number }> = [];
			if (mesh && scheme === 4)
				for (let i = 0; i < 4; i++) {
					const n = varint();
					crease.push({ left: n, read: n ? bitStream() : () => fail() });
				}
			const turns: boolean[] = [];
			if (mesh && scheme === 5) {
				const n = i32();
				if (n < 0 || n > t!.vertex.length) fail();
				const read = bitStream();
				for (let i = 0, on = true; i < n; i++) turns.push((on = read() ? on : !on));
			}

			const guess = new Int32Array(parts);
			let apply: (i: number) => void;
			let toOct = (_x: number, _y: number, _z: number): void => {};
			if (transform === 1) {
				const min = i32(), max = i32(), range = max - min + 1;
				if (min > max) fail();
				apply = (i) => {
					for (let k = 0; k < parts; k++) {
						const v = Math.min(max, Math.max(min, guess[k]!)) + out[i * parts + k]!;
						out[i * parts + k] = v > max ? v - range : v < min ? v + range : v;
					}
				};
			} else if (transform === 3) {
				const steps = i32();
				i32();
				if (parts !== 2 || !(steps & 1) || steps < 3) fail();
				const top = steps - 1, mid = top / 2;
				const flip = (s: number, u: number): [number, number] => {
					const a = s >= 0 && u >= 0 ? 1 : s <= 0 && u <= 0 ? -1 : s > 0 ? 1 : -1;
					const b = s >= 0 && u >= 0 ? 1 : s <= 0 && u <= 0 ? -1 : u > 0 ? 1 : -1;
					const x = 2 * s - a * mid, y = 2 * u - b * mid;
					return a === b ? [trunc((a * mid - y) / 2), trunc((b * mid - x) / 2)] : [trunc((y + a * mid) / 2), trunc((x + b * mid) / 2)];
				};
				const rotate = (x: number, y: number, n: number): [number, number] => (n === 1 ? [y, -x] : n === 2 ? [-x, -y] : n === 3 ? [-y, x] : [x, y]);
				const wrap = (x: number): number => (x > mid ? x - steps : x < -mid ? x + steps : x);
				apply = (i) => {
					let x = guess[0]! - mid, y = guess[1]! - mid;
					const inside = abs(x) + abs(y) <= mid;
					if (!inside) [x, y] = flip(x, y);
					const turn = x ? (x > 0 ? (y >= 0 ? 2 : 1) : y <= 0 ? 0 : 3) : y ? (y > 0 ? 3 : 1) : 0;
					[x, y] = rotate(x, y, turn);
					[x, y] = rotate(wrap(x + out[i * 2]!), wrap(y + out[i * 2 + 1]!), (4 - turn) % 4);
					if (!inside) [x, y] = flip(x, y);
					out[i * 2] = x + mid;
					out[i * 2 + 1] = y + mid;
				};
				toOct = (x, y, z) => {
					let s: number, u: number;
					if (x >= 0) (s = y + mid), (u = z + mid);
					else (s = y < 0 ? abs(z) : top - abs(z)), (u = z < 0 ? abs(y) : top - abs(y));
					if ((!s && !u) || (!s && u === top) || (s === top && !u)) s = u = top;
					else if (!s && u > mid) u = top - u;
					else if (s === top && u < mid) u = top - u;
					else if (u === top && s < mid) s = top - s;
					else if (!u && s > mid) s = top - s;
					guess[0] = s;
					guess[1] = u;
				};
				if (mesh && scheme === 6) crease.push({ left: 0, read: bitStream() });
				// The guess for a normal: the sum of the faces around it, weighted by area.
				if (mesh && scheme === 6) {
					const pos = position!;
					const P = (c: number, k: number): number => pos.ints[pos.map[order.points[entry[t!.vertex[c]!]!]!]! * 3 + k]!;
					const flipped = crease[0]!.read;
					for (let i = 0; i < count; i++) {
						const start = corners[i]!;
						const n = [0, 0, 0];
						for (let c = start, right = false; c >= 0; ) {
							const a = next(c), b = prev(c);
							const d = [0, 1, 2].map((k) => P(a, k) - P(start, k)), e = [0, 1, 2].map((k) => P(b, k) - P(start, k));
							for (let k = 0; k < 3; k++) n[k]! += d[(k + 1) % 3]! * e[(k + 2) % 3]! - d[(k + 2) % 3]! * e[(k + 1) % 3]!;
							c = right ? swingRight(t!, c) : swingLeft(t!, c);
							if (c === start) break;
							if (c < 0 && !right) (right = true), (c = swingRight(t!, start));
						}
						const size = abs(n[0]!) + abs(n[1]!) + abs(n[2]!);
						let [x, y, z] = n as [number, number, number];
						if (size > 1 << 29) {
							const q = div(size, 1 << 29);
							(x = div(x, q)), (y = div(y, q)), (z = div(z, q));
						}
						const sum = abs(x) + abs(y) + abs(z);
						if (!sum) x = mid;
						else {
							x = div(x * mid, sum);
							y = div(y * mid, sum);
							z = (z >= 0 ? 1 : -1) * (mid - abs(x) - abs(y));
						}
						const s = flipped() ? -1 : 1;
						toOct(x * s, y * s, z * s);
						apply(i);
					}
					return;
				}
			} else fail(`prediction transform ${transform} is not supported`);

			const previous = (i: number): void => {
				for (let k = 0; k < parts; k++) guess[k] = i ? out[(i - 1) * parts + k]! : 0;
			};
			/** The fourth corner of the parallelogram made with the face across from corner `c`, added to `sum`. */
			const across = (i: number, c: number, sum: { [k: number]: number }): boolean => {
				const o = t!.opposite(c);
				if (o < 0) return false;
				const e = entry[t!.vertex[o]!]!, n = entry[t!.vertex[next(o)]!]!, p = entry[t!.vertex[prev(o)]!]!;
				if (e >= i || n >= i || p >= i || e < 0 || n < 0 || p < 0) return false;
				for (let k = 0; k < parts; k++) sum[k]! += out[n * parts + k]! + out[p * parts + k]! - out[e * parts + k]!;
				return true;
			};
			const uv = mesh && scheme === 5 ? uvGuess(order, out, turns, position!, guess) : undefined;
			const sum = new Array<number>(parts);
			for (let i = 0; i < count; i++) {
				if (uv) {
					if (!uv(i)) previous(i);
				} else if (mesh && i) {
					const start = corners[i]!;
					sum.fill(0);
					let used = 0;
					if (scheme === 1) used = +across(i, start, sum);
					else if (scheme === 2) {
						for (let c = start; c >= 0; ) {
							used += +across(i, c, sum);
							c = swingRight(t!, c);
							if (c === start) break;
						}
					} else {
						const found: number[][] = [];
						for (let c = start, right = false; c >= 0 && found.length < 4; ) {
							const one = new Array<number>(parts).fill(0);
							if (across(i, c, one)) found.push(one);
							c = right ? swingRight(t!, c) : swingLeft(t!, c);
							if (c === start) break;
							if (c < 0 && !right) (right = true), (c = swingRight(t!, start));
						}
						const flags = crease[found.length - 1];
						for (const one of found) {
							if (--flags!.left < 0) fail();
							if (flags!.read()) continue;
							used++;
							for (let k = 0; k < parts; k++) sum[k]! += one[k]!;
						}
					}
					if (used) for (let k = 0; k < parts; k++) guess[k] = div(sum[k]!, used);
					else previous(i);
				} else previous(i);
				apply!(i);
			}
		};

		/** Guesses UVs from the other two corners' and the triangle's shape. Fills `guess`; `false`: use the last value. */
		const uvGuess = (order: Order, out: Int32Array, turns: boolean[], pos: Attribute, guess: Int32Array): ((i: number) => boolean) => {
			const { table: t, corners, entry, points } = order;
			const P = (e: number, k: number): number => pos.ints[pos.map[points[e]!]! * 3 + k]!;
			const root = (n: number): number => {
				let r = trunc(Math.sqrt(n));
				while (r * r > n) r--;
				while ((r + 1) * (r + 1) <= n) r++;
				return r;
			};
			return (i) => {
				const n = entry[t!.vertex[next(corners[i]!)]!]!, p = entry[t!.vertex[prev(corners[i]!)]!]!;
				if (n < i && p < i) {
					const nu = out[n * 2]!, nv = out[n * 2 + 1]!, du = out[p * 2]! - nu, dv = out[p * 2 + 1]! - nv;
					if (!du && !dv) return (guess[0] = nu), (guess[1] = nv), true;
					const e = [0, 1, 2].map((k) => P(p, k) - P(n, k)), c = [0, 1, 2].map((k) => P(i, k) - P(n, k));
					const len = e[0]! ** 2 + e[1]! ** 2 + e[2]! ** 2;
					if (len) {
						const along = e[0]! * c[0]! + e[1]! * c[1]! + e[2]! * c[2]!;
						const turn = turns.length ? turns.pop()! : fail();
						const reach = Math.max(abs(nu), abs(nv), abs(du), abs(dv), abs(e[0]!), abs(e[1]!), abs(e[2]!), 1);
						// How far the tip is from the edge, squared (its foot on the edge rounded to whole steps).
						const off = (foot: (k: number) => number): number => [0, 1, 2].reduce((s, k) => s + (c[k]! - foot(k)) ** 2, 0);
						if (abs(along) * reach < 2 ** 50) {
							const far = off((k) => div(along * e[k]!, len));
							const h = far * len < 2 ** 52 ? root(far * len) : Infinity;
							if (h * reach < 2 ** 50 && len * reach < 2 ** 50) {
								guess[0] = div(nu * len + along * du + (turn ? h * dv : -h * dv), len);
								guess[1] = div(nv * len + along * dv + (turn ? -h * du : h * du), len);
								return true;
							}
						}
						// Finely quantized positions: the same with big integers.
						const B = BigInt, L = B(len), A = e.reduce((s, v, k) => s + B(v) * B(c[k]!), 0n);
						const far = c.reduce((s, v, k) => s + (B(v) - (A * B(e[k]!)) / L) ** 2n, 0n) * L;
						let h = B(trunc(Math.sqrt(Number(far))));
						while (h * h > far) h -= (h * h - far) / (2n * h) + 1n;
						while ((h + 1n) * (h + 1n) <= far) h += 1n;
						if (!turn) h = -h;
						guess[0] = Number((B(nu) * L + A * B(du) + h * B(dv)) / L);
						guess[1] = Number((B(nv) * L + A * B(dv) - h * B(du)) / L);
						return true;
					}
				}
				const from = n < i ? n : -1;
				if (from < 0) return false;
				guess[0] = out[from * 2]!;
				guess[1] = out[from * 2 + 1]!;
				return true;
			};
		};

		/** A bit reader over 32-bit words, highest bit first. */
		const words = (): ((n: number) => number) => {
			const size = i32();
			if (size <= 0 || size & 3) fail();
			const start = skip(size);
			let p = 0;
			return (n) => {
				if (p + n > size * 8) fail();
				let v = 0;
				for (; n--; p++) v = v * 2 + ((data[start + ((p >> 3) ^ 3)]! >> (7 - (p & 7))) & 1);
				return v;
			};
		};
		/** Reads points stored as a k-d tree: every attribute's components are its dimensions, and cells halve in turn. */
		const tree = (list: readonly Attribute[]): void => {
			const level = u8();
			const size = list.reduce((s, a) => s + (a.parts = a.size), 0);
			const depth = i32(), total = i32();
			if (level > 6 || depth < 0 || depth > 32 || total !== points || !size) fail();
			const all = new Uint32Array(points * size);
			let done = 0;
			if (points) {
				const streams = level < 2 ? [] : Array.from({ length: level < 4 ? 1 : 33 }, bitStream);
				const plain = level < 2 ? words() : undefined;
				const count = (n: number): number => {
					let v = 0;
					if (plain) return plain(n);
					for (let i = 0; i < n; i++) v = v * 2 + +streams[level < 4 ? 0 : i]!();
					return v;
				};
				const rest = words(), axes = words(), half = words();
				const base = [new Uint32Array(size)], levels = [new Uint8Array(size)];
				const stack = [[points, 0, 0]];
				for (let cell; (cell = stack.pop()); ) {
					const [n, last, k] = cell as [number, number, number];
					const from = base[k]!, used = levels[k]!;
					let axis = (last + 1) % size;
					if (level === 6) {
						axis = 0;
						if (n < 64) for (let i = 1; i < size; i++) axis = used[axis]! > used[i]! ? i : axis;
						else axis = axes(4);
						if (axis >= size) fail();
					}
					const left = depth - used[axis]!;
					if (!left) {
						for (let i = 0; i < n; i++) all.set(from, done++ * size);
					} else if (n < 3) {
						for (let i = 0; i < n; i++, done++)
							for (let j = 0; j < size; j++) {
								const d = (axis + j) % size;
								all[done * size + d] = from[d]! + rest(depth - used[d]!);
							}
					} else {
						const less = (n >> 1) - count(31 - Math.clz32(n));
						if (less < 0) fail();
						const low = less * 2 === n || half(1) ? less : n - less;
						(base[k + 1] ??= new Uint32Array(size)).set(from);
						base[k + 1]![axis]! += 2 ** (left - 1);
						used[axis]!++;
						(levels[k + 1] ??= new Uint8Array(size)).set(used);
						if (low) stack.push([low, axis, k]);
						if (n - low) stack.push([n - low, axis, k + 1]);
					}
				}
			}
			let from = 0;
			for (const a of list) {
				a.map = Int32Array.from({ length: points }, (_, i) => i);
				const Arr = ARRAYS[a.dataType] ?? fail(`attribute type ${a.dataType} is not supported`);
				const out = (a.values = new Arr(points * a.size));
				for (let i = 0; i < points; i++) for (let k = 0; k < a.size; k++) out[i * a.size + k] = all[i * size + from + k]!;
				from += a.size;
			}
			// How to get the floats back, then the lowest values of the signed ones.
			from = 0;
			for (const a of list) {
				if (a.dataType === 9) {
					const min = Array.from({ length: a.size }, f32);
					const delta = Math.fround(f32() / (2 ** u8() - 1));
					const out = a.values as Float32Array;
					for (let i = 0; i < out.length; i++) out[i] = Math.fround(all[((i / a.size) | 0) * size + from + (i % a.size)]! * delta) + min[i % a.size]!;
				}
				from += a.size;
			}
			for (const a of list)
				if (a.dataType < 6 && a.dataType & 1) {
					const out = a.values as Int32Array;
					for (let k = 0; k < a.size; k++) {
						const v = varint(), min = v % 2 ? -(v + 1) / 2 : v / 2;
						for (let i = k; i < out.length; i += a.size) out[i]! += min;
					}
				}
		};

		const all: Attribute[] = [];
		const inTree = !mesh && method;
		const groups = Array.from({ length: u8() }, () => orderOf()).map((order) => {
			const list = Array.from({ length: varint() }, (): Attribute => {
				const type = u8(), dataType = u8(), size = u8();
				u8();
				return { type, dataType, size, id: varint(), kind: 0, ints: new Int32Array(0), parts: 0, map: new Int32Array(0), values: [] };
			});
			for (const a of list) a.kind = inTree ? 0 : u8();
			all.push(...list);
			return { order, list };
		});
		for (const { order: make, list } of groups) {
			if (inTree) {
				tree(list);
				continue;
			}
			const order = make();
			const n = order.points.length;
			const map = new Int32Array(points);
			if (order.table) for (let c = 0; c < faces!.length; c++) map[faces![c]!] = order.entry[order.table.vertex[c]!]!;
			else for (let i = 0; i < points; i++) map[i] = i;
			for (const a of list) {
				a.map = map;
				if (!a.kind) {
					const Arr = ARRAYS[a.dataType] ?? fail(`attribute type ${a.dataType} is not supported`);
					const bytes = n * a.size * Arr.BYTES_PER_ELEMENT;
					const from = skip(bytes);
					a.values = new Arr(data.slice(from, from + bytes).buffer);
					continue;
				}
				const parts = (a.parts = a.kind === 3 ? 2 : a.size);
				const scheme = (u8() << 24) >> 24;
				const transform = scheme !== -2 ? (u8() << 24) >> 24 : -1;
				const count = n * parts;
				if (u8()) a.ints = symbols(count, parts);
				else {
					const width = u8();
					a.ints = new Int32Array(count);
					for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) a.ints[i]! |= u8() << (8 * k);
				}
				const v = a.ints;
				if (transform !== 3) for (let i = 0; i < count; i++) v[i] = (v[i]! >>> 1) ^ -(v[i]! & 1);
				if (scheme !== -2) predict(scheme, transform, order, v, parts, all.find((o) => o.type === 0 && o.parts === 3 && o.ints.length));
				a.values = v;
			}
			for (const a of list) {
				if (a.kind === 2) {
					const min = Array.from({ length: a.size }, f32);
					const range = f32(), steps = 2 ** u8() - 1;
					const delta = Math.fround(range / steps);
					a.values = Float32Array.from(a.ints, (v, i) => Math.fround(v * delta) + min[i % a.size]!);
				} else if (a.kind === 3) {
					const scale = 2 / (2 ** u8() - 2);
					const out = new Float32Array(n * 3);
					for (let i = 0; i < n; i++) {
						let y = a.ints[i * 2]! * scale - 1, z = a.ints[i * 2 + 1]! * scale - 1;
						const x = 1 - abs(y) - abs(z), o = Math.max(0, -x);
						y += y < 0 ? o : -o;
						z += z < 0 ? o : -o;
						const l = Math.hypot(x, y, z) || 1;
						out.set([x / l, y / l, z / l], i * 3);
					}
					a.values = out;
				}
			}
		}

		const TYPES = { Float32Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Uint32Array };
		const attributes: Record<string, DracoMeshData['attributes'][string]> = {};
		for (const name of Object.keys(wanted)) {
			const { id, type, itemSize } = wanted[name]!;
			const a = all.find((o) => o.id === id);
			if (!a) continue;
			const out = (attributes[name] = new TYPES[type](points * itemSize));
			for (let p = 0; p < points; p++) for (let k = 0; k < itemSize && k < a.size; k++) out[p * itemSize + k] = a.values[a.map[p]! * a.size + k]!;
		}
		return faces ? { indices: new Uint32Array(faces), attributes } : { attributes };
	};
}

let decode: Decode | undefined;
/** Decodes one Draco mesh or point cloud on this thread. */
export const decodeDraco: Decode = (data, attributes) => (decode ??= dracoDecoder())(data, attributes);
