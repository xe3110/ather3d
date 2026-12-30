// PNG files, written with the platform's own compressor.
let crcTable: Uint32Array | undefined;
/** @internal */
export const crc32 = (bytes: Uint8Array): number => {
	crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
		for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
		return n;
	});
	let c = -1;
	for (const b of bytes) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
	return ~c >>> 0;
};

/** @internal RGBA pixels as a PNG file. */
export async function encodePNG(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
	// Each row as its differences from the pixel to the left, which compress better.
	const row = width * 4, raw = new Uint8Array((row + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (row + 1)] = 1;
		for (let x = 0; x < row; x++) raw[y * (row + 1) + 1 + x] = rgba[y * row + x]! - (x < 4 ? 0 : rgba[y * row + x - 4]!);
	}
	const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
	const head = new Uint8Array(13), size = new DataView(head.buffer);
	size.setUint32(0, width);
	size.setUint32(4, height);
	head.set([8, 6], 8);
	const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
	for (const [name, data] of [['IHDR', head], ['IDAT', packed], ['IEND', new Uint8Array()]] as const) {
		const chunk = new Uint8Array(data.length + 12), view = new DataView(chunk.buffer);
		view.setUint32(0, data.length);
		chunk.set(new TextEncoder().encode(name), 4);
		chunk.set(data, 8);
		view.setUint32(data.length + 8, crc32(chunk.subarray(4, data.length + 8)));
		parts.push(chunk);
	}
	return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}
