import type { TextureData } from '../core/index.ts';

// CIE XYZ to linear sRGB (Rec. 709 primaries, D65 white): for `32-bit_rle_xyze` files.
const XYZ_TO_RGB = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];

/**
 * Decodes a Radiance `.hdr` (RGBE, or XYZE turned into linear sRGB) image into an `rgba16float` texture, for
 * example an equirectangular environment for `prefilterEnvironment()`. Reads flat, old-style run-length-encoded
 * and new-style run-length-encoded scanlines, in any of the eight orientations (`-Y height +X width`, the usual
 * one, `+Y height -X width`, `+X width -Y height` and so on), and returns row 0 at the top. Throws on a file that
 * is not a Radiance image or is cut short.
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
	let xyz = false;
	for (let l = line(); l !== ''; l = line()) {
		if (l.startsWith('FORMAT=')) {
			if (l === 'FORMAT=32-bit_rle_xyze') xyz = true;
			else if (l !== 'FORMAT=32-bit_rle_rgbe') throw new Error(`ather3d: .hdr ${l} is not supported`);
		}
		if (pos >= bytes.length) throw new Error('ather3d: .hdr header has no end');
	}
	// Two axes: the first steps once a scanline, the second runs along each scanline.
	const size = /^([-+])([XY]) (\d+) ([-+])([XY]) (\d+)$/.exec(line().trim());
	if (!size || size[2] === size[5]) throw new Error('ather3d: .hdr resolution line is not like "-Y height +X width"');
	const [, s1, a1, n1s, s2, , n2s] = size;
	const n1 = Number(n1s), n2 = Number(n2s);
	const width = a1 === 'Y' ? n2 : n1, height = a1 === 'Y' ? n1 : n2;
	// Where step k along an axis lands: +X runs right, +Y runs up (so -Y starts at the top row).
	const along = (sign: string | undefined, axis: string, k: number, n: number): number => ((axis === 'Y') === (sign === '-') ? k : n - 1 - k);
	const data = new Float32Array(width * height * 4);
	const row = new Uint8Array(n2 * 4);
	for (let i = 0; i < n1; i++) {
		if (n2 >= 8 && n2 < 32768 && bytes[pos] === 2 && bytes[pos + 1] === 2 && !(bytes[pos + 2]! & 128)) {
			if (((bytes[pos + 2]! << 8) | bytes[pos + 3]!) !== n2) throw new Error('ather3d: .hdr scanline width mismatch');
			pos += 4;
			// Each of the 4 channels is its own run-length-encoded plane.
			for (let c = 0; c < 4; c++) {
				for (let x = 0; x < n2; ) {
					let n = bytes[pos++]!;
					if (n > 128) {
						n -= 128;
						const v = bytes[pos++]!;
						if (x + n > n2) throw new Error('ather3d: .hdr run overflows its scanline');
						for (; n > 0; n--) row[x++ * 4 + c] = v;
					} else {
						if (n === 0 || x + n > n2) throw new Error('ather3d: bad .hdr run');
						for (; n > 0; n--) row[x++ * 4 + c] = bytes[pos++]!;
					}
				}
			}
			if (pos > bytes.length) throw new Error('ather3d: .hdr data ends early');
		} else {
			// Flat pixels, where (1, 1, 1, n) repeats the pixel before n times (old-style runs; each run straight after
			// another multiplies its count by 256 more).
			for (let x = 0, shift = 0; x < n2; pos += 4) {
				if (pos + 4 > bytes.length) throw new Error('ather3d: .hdr data ends early');
				if (bytes[pos] === 1 && bytes[pos + 1] === 1 && bytes[pos + 2] === 1) {
					if (x === 0) throw new Error('ather3d: .hdr run at the start of a scanline');
					let n = bytes[pos + 3]! << shift;
					if (x + n > n2) throw new Error('ather3d: .hdr run overflows its scanline');
					for (; n > 0; n--, x++) row.copyWithin(x * 4, x * 4 - 4, x * 4);
					shift += 8;
				} else {
					row.set(bytes.subarray(pos, pos + 4), x++ * 4);
					shift = 0;
				}
			}
		}
		for (let j = 0; j < n2; j++) {
			const e = row[j * 4 + 3]!;
			const f = e ? 2 ** (e - 136) : 0;
			const x = a1 === 'X' ? along(s1, 'X', i, n1) : along(s2, 'X', j, n2);
			const y = a1 === 'Y' ? along(s1, 'Y', i, n1) : along(s2, 'Y', j, n2);
			const o = (y * width + x) * 4;
			const r = row[j * 4]! * f, g = row[j * 4 + 1]! * f, b = row[j * 4 + 2]! * f;
			if (xyz) for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, XYZ_TO_RGB[c * 3]! * r + XYZ_TO_RGB[c * 3 + 1]! * g + XYZ_TO_RGB[c * 3 + 2]! * b);
			else (data[o] = r), (data[o + 1] = g), (data[o + 2] = b);
			data[o + 3] = 1;
		}
	}
	return { width, height, format: 'rgba16float', data, wrapS: 'repeat', wrapT: 'clamp-to-edge' };
}
