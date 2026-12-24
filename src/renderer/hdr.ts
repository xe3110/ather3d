import type { TextureData } from '../core/index.ts';

/**
 * Decodes a Radiance `.hdr` (RGBE) image into an `rgba16float` texture, for example an equirectangular
 * environment for `prefilterEnvironment()`. Reads flat and (new-style) run-length-encoded scanlines with the usual
 * `-Y height +X width` orientation (row 0 at the top). Throws on anything else.
 */
export function decodeRGBE(bytes: Uint8Array): TextureData {
	let pos = 0;
	const line = (): string => {
		let s = '';
		while (pos < bytes.length && bytes[pos] !== 10) s += String.fromCharCode(bytes[pos++]!);
		pos++;
		return s;
	};
	if (!line().startsWith('#?')) throw new Error('ather3d: not a Radiance .hdr file');
	for (let l = line(); l !== ''; l = line()) {
		if (l.startsWith('FORMAT=') && l !== 'FORMAT=32-bit_rle_rgbe') throw new Error(`ather3d: .hdr ${l} is not supported`);
		if (pos >= bytes.length) throw new Error('ather3d: .hdr header has no end');
	}
	const size = /^-Y (\d+) \+X (\d+)$/.exec(line());
	if (!size) throw new Error('ather3d: .hdr orientation is not "-Y height +X width"');
	const height = Number(size[1]), width = Number(size[2]);
	const data = new Float32Array(width * height * 4);
	const row = new Uint8Array(width * 4);
	for (let y = 0; y < height; y++) {
		if (width >= 8 && width < 32768 && bytes[pos] === 2 && bytes[pos + 1] === 2 && !(bytes[pos + 2]! & 128)) {
			if (((bytes[pos + 2]! << 8) | bytes[pos + 3]!) !== width) throw new Error('ather3d: .hdr scanline width mismatch');
			pos += 4;
			// Each of the 4 channels is its own run-length-encoded plane.
			for (let c = 0; c < 4; c++) {
				for (let x = 0; x < width; ) {
					let n = bytes[pos++]!;
					if (n > 128) {
						n -= 128;
						const v = bytes[pos++]!;
						if (x + n > width) throw new Error('ather3d: .hdr run overflows its scanline');
						for (; n > 0; n--) row[x++ * 4 + c] = v;
					} else {
						if (n === 0 || x + n > width) throw new Error('ather3d: bad .hdr run');
						for (; n > 0; n--) row[x++ * 4 + c] = bytes[pos++]!;
					}
				}
			}
		} else {
			if (pos + width * 4 > bytes.length) throw new Error('ather3d: .hdr data ends early');
			row.set(bytes.subarray(pos, pos + width * 4));
			pos += width * 4;
		}
		for (let x = 0; x < width; x++) {
			const e = row[x * 4 + 3]!;
			const f = e ? 2 ** (e - 136) : 0;
			const o = (y * width + x) * 4;
			data[o] = row[x * 4]! * f;
			data[o + 1] = row[x * 4 + 1]! * f;
			data[o + 2] = row[x * 4 + 2]! * f;
			data[o + 3] = 1;
		}
	}
	return { width, height, format: 'rgba16float', data, wrapS: 'repeat', wrapT: 'clamp-to-edge' };
}
