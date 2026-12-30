// Brotli (RFC 7932), for runtimes whose DecompressionStream lacks it. Loaded on demand; its dictionary, twenty times as
// big, only for data that uses a word of it.

/** The standard dictionary, and what can be done to its words: put between two others, and cut or capitalized. */
export interface Words {
	readonly data: Uint8Array;
	readonly forms: readonly (readonly [before: string, change: number, after: string])[];
}
type Code = readonly [counts: Uint16Array, symbols: Uint16Array];

const starts = (from: number, extra: readonly number[]): number[] => extra.map((_, i) => extra.slice(0, i).reduce((sum, n) => sum + (1 << n), from));
const digits = (s: string): number[] => [...s].map((c) => parseInt(c, 36));
const INSERT = digits('00000011223344556789ace').concat(24), COPY = digits('0000000011223344556789a').concat(24), BLOCK = digits('222233334444555566789abcd').concat(24);
const INSERTS = starts(0, INSERT), COPIES = starts(2, COPY), BLOCKS = starts(1, BLOCK);
/** Where the insert and copy lengths of each 64 commands start. */
const INSERT_FROM = digits('0000880g8gg'), COPY_FROM = digits('080808g0g8g');
/** How long, in bits, the index of a word of each length is. */
const BITS = digits('0000aabbaaaaa998778776655');
/** What the last byte says of the next, for text: by punctuation, vowels and the like. */
const KINDS = digits('000000000110010000000000000000002343353467338393bbbbbbbbbb886a73' + '3cdddcdddcdddddcdddddcddddd63733' + '3efffefffefffffefffffefffff63730');

/** Unpacks `src`. Without `words`, gives `undefined` if they are needed. */
export function unbrotli(src: Uint8Array, words?: Words): Uint8Array<ArrayBuffer> | undefined {
	let at = 0, held = 0, have = 0, out = new Uint8Array(src.length * 4 + 1024), pos = 0;
	const bits = (n: number): number => {
		while (have < n) {
			// Some zeros beyond the end do no harm; many mean that it is cut short.
			if (at > src.length + 8) throw new Error('ather3d: Brotli data is cut short');
			held |= (src[at++] ?? 0) << have, (have += 8);
		}
		const v = held & ((1 << n) - 1);
		(held >>>= n), (have -= n);
		return v;
	};
	const many = (n: number): number => (n > 16 ? bits(16) + bits(n - 16) * 65536 : bits(n));
	const align = (): void => void bits(have & 7);
	const room = (n: number): void => {
		if (pos + n <= out.length) return;
		const more = new Uint8Array(Math.max(out.length * 2, pos + n));
		more.set(out);
		out = more;
	};
	const codeOf = (lengths: readonly number[]): Code => {
		const counts = new Uint16Array(16), symbols: number[] = [];
		for (let l = 1; l < 16; l++) lengths.forEach((k, s) => void (k === l && (counts[l]!++, symbols.push(s))));
		return [counts, Uint16Array.from(symbols)];
	};
	const read = ([counts, symbols]: Code): number => {
		if (symbols.length < 2) return symbols[0] ?? 0;
		for (let l = 1, code = 0, first = 0, index = 0; l < 16; l++) {
			code |= bits(1);
			const n = counts[l]!;
			if (code - first < n) return symbols[index + code - first]!;
			(index += n), (first = (first + n) << 1), (code <<= 1);
		}
		throw new Error('ather3d: Brotli data is damaged');
	};
	const readCode = (size: number): Code => {
		const kind = bits(2), lengths: number[] = Array(size).fill(0);
		if (kind === 1) {
			// Up to four symbols, by name.
			const n = bits(2) + 1, names = Array.from({ length: n }, () => bits(32 - Math.clz32(size - 1)));
			const shape = [[1], [1, 1], [1, 2, 2], n === 4 && bits(1) ? [1, 2, 3, 3] : [2, 2, 2, 2]][n - 1]!;
			names.forEach((s, i) => (lengths[s] = shape[i]!));
			return codeOf(lengths);
		}
		const own: number[] = Array(18).fill(0);
		for (let i = kind, space = 32; i < 18 && space > 0; i++) {
			while (have < 4) held |= (src[at++] ?? 0) << have, (have += 8);
			const peek = held & 15, l = digits('0432043104320435')[peek]!;
			bits(digits('2223222422232224')[peek]!);
			own[digits('123405h6g789abcdef')[i]!] = l;
			if (l) space -= 32 >> l;
		}
		const code = codeOf(own);
		for (let i = 0, space = 32768, last = 8, before = 0, run = 0; i < size && space > 0; ) {
			const s = read(code);
			if (s < 16) {
				lengths[i++] = s;
				if (s) (last = s), (space -= 32768 >> s);
				before = 0;
				continue;
			}
			// The last length or zero, some times over; a second such right after multiplies it.
			const was = before === s ? run : 0, wide = s - 14;
			run = (was ? (was - 2) << wide : 0) + bits(wide) + 3;
			for (let k = was; k < run && i < size; k++) if (((lengths[i++] = s === 16 ? last : 0), s === 16)) space -= 32768 >> last;
			before = s;
		}
		return codeOf(lengths);
	};
	const small = (): number => {
		if (!bits(1)) return 1;
		const n = bits(3);
		return 1 + (1 << n) + bits(n);
	};
	/** Which code each kind of place uses. */
	const readMap = (size: number): [codes: number, map: Uint8Array] => {
		const codes = small(), map = new Uint8Array(size);
		if (codes < 2) return [codes, map];
		const runs = bits(1) && bits(4) + 1, code = readCode(codes + runs);
		for (let i = 0; i < size; ) {
			const s = read(code);
			if (s && s <= runs) i += (1 << s) + bits(s);
			else map[i++] = s && s - runs;
		}
		if (bits(1)) {
			const front = Array.from({ length: 256 }, (_, i) => i);
			map.forEach((v, i) => {
				const [k] = front.splice(v, 1);
				front.unshift((map[i] = k!));
			});
		}
		return [codes, map];
	};

	let wide = 16;
	if (bits(1)) wide = 17 + bits(3);
	if (wide === 17) wide = 8 + (bits(3) || 9);
	const window = (1 << wide) - 16, ring = [16, 15, 11, 4];
	for (let last = 0; !last; ) {
		last = bits(1);
		if (last && bits(1)) break;
		const nibbles = bits(2) + 4;
		if (nibbles === 7) {
			// Something else's bytes.
			bits(1);
			const n = bits(2), skip = n && many(n * 8) + 1;
			align();
			(at += skip - (have >> 3)), (have = held = 0);
			continue;
		}
		const size = many(nibbles * 4) + 1, end = pos + size;
		room(size);
		if (!last && bits(1)) {
			align();
			(at -= have >> 3), (have = held = 0);
			out.set(src.subarray(at, at + size), pos);
			(at += size), (pos = end);
			continue;
		}
		// Literals, commands and distances each come in blocks that switch between sets of codes.
		const blocks = [0, 1, 2].map(() => {
			const kinds = small(), b = { kinds, now: 0, was: 1, left: Infinity, next() {} };
			if (kinds > 1) {
				const kind = readCode(kinds + 2), count = readCode(26), length = (): number => { const s = read(count); return BLOCKS[s]! + many(BLOCK[s]!); };
				b.left = length();
				b.next = () => {
					if (!b.left) {
						const s = read(kind), k = s === 0 ? b.was : s === 1 ? (b.now + 1) % kinds : s - 2;
						(b.was = b.now), (b.now = k), (b.left = length());
					}
					b.left--;
				};
			}
			return b;
		}) as [Block, Block, Block];
		const [literal, command, far] = blocks, postfix = bits(2), direct = bits(4) << postfix, modes = Array.from({ length: literal.kinds }, () => bits(2));
		const [literals, literalMap] = readMap(literal.kinds * 64), [fars, farMap] = readMap(far.kinds * 4);
		const [literalCodes, commandCodes, farCodes] = [[literals, 256], [command.kinds, 704], [fars, 16 + direct + (48 << postfix)]].map(([n, of]) => Array.from({ length: n! }, () => readCode(of!))) as [Code[], Code[], Code[]];
		while (pos < end) {
			command.next();
			const c = read(commandCodes[command.now]!), cell = c >> 6;
			const i = INSERT_FROM[cell]! + ((c >> 3) & 7), j = COPY_FROM[cell]! + (c & 7);
			let insert = INSERTS[i]! + many(INSERT[i]!);
			const copy = COPIES[j]! + many(COPY[j]!);
			while (insert--) {
				literal.next();
				const a = out[pos - 1] ?? 0, b = out[pos - 2] ?? 0, mode = modes[literal.now]!;
				const context = mode === 0 ? a & 63 : mode === 1 ? a >> 2 : mode === 2 ? (a < 128 ? KINDS[a]! * 4 : (a >> 6 === 3 ? 2 : 0) + (a & 1)) | tail(b) : (size3(a) << 3) | size3(b);
				out[pos++] = read(literalCodes[literalMap[literal.now * 64 + context]!]!);
			}
			if (pos >= end) break;
			let d = 0;
			if (cell > 1) {
				far.next();
				d = read(farCodes[farMap[far.now * 4 + Math.min(copy, 5) - 2]!]!);
			}
			let distance: number;
			if (d < 4) distance = ring[3 - d]!;
			else if (d < 16) distance = ring[d < 10 ? 3 : 2]! + [-1, 1, -2, 2, -3, 3][(d - 4) % 6]!;
			else if (d < 16 + direct) distance = d - 15;
			else {
				const k = d - direct - 16, high = k >> postfix, n = 1 + (high >> 1);
				distance = ((((2 + (high & 1)) << n) - 4 + many(n)) << postfix) + (k & ((1 << postfix) - 1)) + direct + 1;
			}
			const reach = Math.min(window, pos);
			if (distance <= reach) {
				if (d) ring.push(distance), ring.shift();
				room(copy);
				for (let k = 0; k < copy; k++, pos++) out[pos] = out[pos - distance]!;
				continue;
			}
			// Beyond what there is: a word of the dictionary.
			if (!words) return undefined;
			const id = distance - reach - 1, n = BITS[copy] ?? 0, from = BITS.slice(0, copy).reduce((sum, b, l) => sum + (b && l << b), 0) + (id & ((1 << n) - 1)) * copy, form = words.forms[id >> n];
			if (!n || !form) throw new Error('ather3d: Brotli data is damaged');
			const [before, change, after] = form;
			const word = words.data.slice(from + (change > 11 ? change - 11 : 0), from + copy - (change < 10 ? change : 0));
			if (change === 10 || change === 11) for (let k = 0; k < word.length && (!k || change === 11); ) {
				const b = word[k]!;
				if (b < 192) (word[k]! ^= b > 96 && b < 123 ? 32 : 0), k++;
				else if (b < 224) (word[k + 1]! ^= 32), (k += 2);
				else (word[k + 2]! ^= 5), (k += 3);
			}
			room(before.length + word.length + after.length);
			for (const part of [before, word, after]) for (const b of part) out[pos++] = typeof b === 'string' ? b.charCodeAt(0) : b;
		}
	}
	return out.slice(0, pos);
}
interface Block {
	kinds: number;
	now: number;
	was: number;
	left: number;
	next(): void;
}
/** What the byte before the last adds, for text, and for numbers. */
const tail = (b: number): number => (b > 223 ? 2 : b > 126 || b < 33 ? 0 : b > 96 && b < 123 ? 3 : (b > 47 && b < 58) || (b > 64 && b < 91) ? 2 : 1);
const size3 = (b: number): number => (b === 0 ? 0 : b < 16 ? 1 : b < 64 ? 2 : b < 128 ? 3 : b < 192 ? 4 : b < 240 ? 5 : b < 255 ? 6 : 7);
