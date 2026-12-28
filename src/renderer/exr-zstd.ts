import { zstdDecompress } from './zstd.ts';
import { registerEXRCodec, type EXRBlock, type EXRChannel } from './exr.ts';

const fail = (why: string): never => {
	throw new Error(`ather3d: decodeEXR: ${why}`);
};

// ---- OpenEXR's ZSTD chunks ----

/**
 * Undoes OpenEXR 3.5's ZSTD compression (see its internal_zstd.c): a 24-byte header ("zstd-exr", format, flags,
 * size), then Zstandard data holding the chunk's 16-bit channel rows (line by line), then its 32-bit ones, each
 * set split into byte planes, and with format 2 and flag 1 stored as deltas along each row.
 */
function unzstd(src: Uint8Array, channels: readonly EXRChannel[], b: EXRBlock, deep?: true | readonly number[]): Uint8Array {
	const size = b.size;
	if (src.length < 24 || [0x7a, 0x73, 0x74, 0x64, 0x2d, 0x65, 0x78, 0x72].some((v, i) => src[i] !== v)) {
		if (src.length !== size) fail('ZSTD chunk without its header');
		return src;
	}
	const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
	const format = dv.getUint32(8, true), flags = dv.getUint32(12, true);
	const payload = dv.getUint32(16, true) + dv.getUint32(20, true) * 2 ** 32;
	if (!((format === 1 && flags === 0) || (format === 2 && !(flags & ~1))) || 24 + payload !== src.length) fail('bad ZSTD chunk header');
	const inner = zstdDecompress(src.subarray(24), size + 16);
	// The rows: per chunk line, per channel, how many samples of how many bytes (the count table: one 4-byte row a line).
	const lines = b.y1 - b.y0 + 1;
	const rows: Array<[number, number]> = [];
	for (let r = 0; r < lines; r++) {
		if (deep === true) rows.push([b.x1 - b.x0 + 1, 4]);
		else
			channels.forEach((c, i) => {
				const y = b.y0 + r;
				rows.push([deep ? deep[r]! : ((y % c.ys) + c.ys) % c.ys ? 0 : b.nx[i]!, c.bytes]);
			});
	}
	const split = rows.reduce((n, [k, w]) => (w === 2 ? n + k * 2 : n), 0);
	if (rows.reduce((n, [k, w]) => n + k * w, 0) !== size) fail('ZSTD chunk does not match its block');
	const segments = split && split < size ? [[split, 2], [size - split, 4]] : [[size, split ? 2 : 4]];
	const sorted = new Uint8Array(size);
	let q = 0, t = 0;
	for (const [len, el] of segments) {
		if (q + 8 > inner.length || inner[q]! + inner[q + 1]! * 256 + inner[q + 2]! * 65536 + inner[q + 3]! * 2 ** 24 !== len || inner[q + 4]! | inner[q + 5]! | inner[q + 6]! | inner[q + 7]!) fail('bad ZSTD chunk');
		q += 8;
		if (q + len! > inner.length) fail('ZSTD chunk ends early');
		const n = len! / el!;
		for (let i = 0; i < n; i++) for (let k = 0; k < el!; k++) sorted[t + i * el! + k] = inner[q + k * n + i]!;
		(q += len!), (t += len!);
	}
	if (q !== inner.length) fail('bad ZSTD chunk');
	// Where each row sits in the sorted order: every 16-bit row, then every 32-bit one.
	const at: number[] = [];
	let s16 = 0, s32 = split;
	for (const [k, w] of rows) at.push(w === 2 ? ((s16 += k * 2), s16 - k * 2) : ((s32 += k * w), s32 - k * w));
	if (format === 2 && flags & 1) {
		const sv = new DataView(sorted.buffer);
		rows.forEach(([k, w], i) => {
			for (let j = 1, o = at[i]!; j < k; j++) {
				if (w === 2) {
					const v = (sorted[o + j * 2]! | (sorted[o + j * 2 + 1]! << 8)) + (sorted[o + j * 2 - 2]! | (sorted[o + j * 2 - 1]! << 8));
					(sorted[o + j * 2] = v), (sorted[o + j * 2 + 1] = v >> 8);
				} else {
					sv.setUint32(o + j * 4, (sv.getUint32(o + j * 4, true) + sv.getUint32(o + j * 4 - 4, true)) >>> 0, true);
				}
			}
		});
	}
	const out = new Uint8Array(size);
	let w = 0;
	rows.forEach(([k, el], i) => {
		out.set(sorted.subarray(at[i]!, at[i]! + k * el), w);
		w += k * el;
	});
	return out;
}

/**
 * Lets `decodeEXR()` read OpenEXR 3.5's ZSTD compression. Call it once; apps that never do leave the Zstandard
 * decoder (about 4 KB gzipped) out of their bundle.
 */
export function useEXRZstd(): void {
	registerEXRCodec(13, unzstd);
}
