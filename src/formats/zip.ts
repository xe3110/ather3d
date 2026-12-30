/** @internal Takes `deflate` (zlib) or `deflate-raw` data apart, with the platform's own code. */
export const inflate = async (data: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw' = 'deflate-raw'): Promise<Uint8Array> =>
	new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer());

/** @internal The files in a zip archive, each unpacked when it is asked for. */
export function unzip(file: Uint8Array): Map<string, () => Promise<Uint8Array>> {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), out = new Map<string, () => Promise<Uint8Array>>();
	let end = file.length - 22;
	while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) throw new Error('ather3d: not a zip archive, or one cut short');
	let o = v.getUint32(end + 16, true), count = v.getUint16(end + 10, true);
	if ((o === 0xffffffff || count === 0xffff) && v.getUint32(end - 20, true) === 0x07064b50) {
		const far = Number(v.getBigUint64(end - 12, true));
		(count = Number(v.getBigUint64(far + 32, true))), (o = Number(v.getBigUint64(far + 48, true)));
	}
	for (let i = 0; i < count; i++) {
		const [name, extra, note] = [28, 30, 32].map((k) => v.getUint16(o + k, true)) as [number, number, number], packed = v.getUint16(o + 10, true);
		let size = v.getUint32(o + 20, true), at = v.getUint32(o + 42, true);
		// Sizes past 32 bits are in an extra part, in order, for those that say so; some write them for small files too.
		for (let x = o + 46 + name; x < o + 46 + name + extra; x += 4 + v.getUint16(x + 2, true)) if (v.getUint16(x, true) === 1) {
			let from = x + 4;
			const long = (): number => Number(v.getBigUint64((from += 8) - 8, true));
			if (v.getUint32(o + 24, true) === 0xffffffff) long();
			if (size === 0xffffffff) size = long();
			if (at === 0xffffffff) at = long();
		}
		out.set(new TextDecoder().decode(file.subarray(o + 46, o + 46 + name)), async () => {
			const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = file.subarray(from, from + size);
			return packed ? inflate(data) : data;
		});
		o += 46 + name + extra + note;
	}
	return out;
}
