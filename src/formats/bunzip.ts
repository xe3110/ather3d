// Takes apart what bzip2 packed, which browsers have no code for. Loaded on demand; imports nothing.
/** @internal */
export function bunzip(data: Uint8Array): Uint8Array {
	let at = 0, hold = 0, held = 0, out = new Uint8Array(data.length * 4 + 1024), size = 0;
	const bits = (n: number): number => {
		if (n > 24) return bits(n - 24) * 2 ** 24 + bits(24);
		for (; held < n; held += 8) { if (at >= data.length) throw new Error('ather3d: the bzip2 data ends too soon'); hold = ((hold & 0xffffff) << 8) | data[at++]!; }
		return (hold >>> (held -= n)) & ((1 << n) - 1);
	};
	const put = (byte: number, times: number): void => {
		if (size + times > out.length) { const more = new Uint8Array((size + times) * 2); more.set(out), (out = more); }
		out.fill(byte, size, (size += times));
	};
	// Files packed in parts are one after another.
	while (data[at] === 66 && data[at + 1] === 90 && data[at + 2] === 104) {
		const most = (data[at + 3]! - 48) * 1e5, next = new Uint32Array(most);
		(at += 4), (held = 0);
		for (; bits(48) === 0x314159265359; ) {
			bits(32);
			if (bits(1)) throw new Error('ather3d: bzip2 data of its first versions can\'t be read');
			const from = bits(24), used = bits(16), order: number[] = [];
			for (let i = 0; i < 16; i++) if (used & (0x8000 >> i)) for (let k = 0, some = bits(16); k < 16; k++) if (some & (0x8000 >> k)) order.push(i * 16 + k);
			const kinds = bits(3), recent = Array.from({ length: kinds }, (_, i) => i), turns = Array.from({ length: bits(15) }, () => { let k = 0; while (bits(1)) k++; recent.unshift(...recent.splice(k, 1)); return recent[0]!; }), last = order.length + 1;
			// For each length of a code: the first number past those of it, and where its symbols are.
			const codes = Array.from({ length: kinds }, () => {
				let long = bits(5);
				const longs = Array.from({ length: last + 1 }, () => { while (bits(1)) long += bits(1) ? -1 : 1; return long; }), sorted: number[] = [], ends: number[] = [0], gaps: number[] = [0];
				for (let l = 1, code = 0; l <= 20; l++) { code *= 2; gaps.push(sorted.length - code); longs.forEach((x, s) => { if (x === l) sorted.push(s), code++; }); ends.push(code); }
				return { sorted, ends, gaps };
			});
			const starts = new Uint32Array(257);
			let count = 0, run = 0, step = 1;
			for (let n = 0; ; n++) {
				const { sorted, ends, gaps } = codes[turns[(n / 50) | 0]!]!;
				let code = 0, l = 0;
				do (code = code * 2 + bits(1)), l++; while (code >= ends[l]!);
				const s = sorted[code + gaps[l]!];
				if (s === undefined) throw new Error('ather3d: the bzip2 data is damaged');
				if (s < 2) { (run += step << s), (step *= 2); continue; }
				if (run) { if (count + run > most) throw new Error('ather3d: the bzip2 data is damaged'); next.fill(order[0]!, count, count + run), (starts[order[0]! + 1]! += run), (count += run), (run = 0), (step = 1); }
				if (s === last) break;
				const byte = order[s - 1]!;
				order.copyWithin(1, 0, s - 1), (order[0] = byte);
				(next[count++] = byte), starts[byte + 1]!++;
			}
			// Sorted by what comes after each byte: back in the order they were.
			for (let i = 0; i < 256; i++) starts[i + 1]! += starts[i]!;
			for (let i = 0; i < count; i++) next[starts[next[i]! & 255]!++]! |= i << 8;
			let p = next[from]! >>> 8, same = 0, before = -1;
			for (let i = 0; i < count; i++) {
				const x = next[p]!, byte = x & 255;
				p = x >>> 8;
				// Four of a kind, and how many more there are.
				if (same === 4) put(before, byte), (same = 0), (before = -1);
				else put(byte, 1), (same = byte === before ? same + 1 : 1), (before = byte);
			}
		}
		bits(32);
		// What is left of the last byte counts for nothing.
	}
	return out.subarray(0, size);
}
