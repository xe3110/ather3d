// What the demo site's asset bakers (bake-people.mjs, bake-nature.mjs) share: a .glb writer, and WebP files made with
// ffmpeg and cwebp.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function glb() {
	const json = { asset: { version: '2.0', generator: 'ather3d scripts/bake-glb.mjs' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], accessors: [], bufferViews: [], buffers: [] };
	const parts = [];
	let size = 0;
	const view = (bytes, extra = {}) => {
		json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...extra });
		const pad = -bytes.length & 3;
		parts.push(bytes, Buffer.alloc(pad));
		size += bytes.length + pad;
		return json.bufferViews.length - 1;
	};
	const accessor = (array, type, extra = {}, viewExtra = {}) => {
		const componentType = { Int8Array: 5120, Uint8Array: 5121, Int16Array: 5122, Uint16Array: 5123, Float32Array: 5126 }[array.constructor.name];
		const per = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type] + (viewExtra.byteStride ? viewExtra.byteStride / array.BYTES_PER_ELEMENT - { VEC3: 3 }[type] : 0);
		json.accessors.push({ bufferView: view(Buffer.from(array.buffer, array.byteOffset, array.byteLength), viewExtra), componentType, count: array.length / per, type, ...extra });
		return json.accessors.length - 1;
	};
	const write = (file) => {
		json.buffers = [{ byteLength: size }];
		let text = Buffer.from(JSON.stringify(json));
		text = Buffer.concat([text, Buffer.alloc(-text.length & 3, 32)]);
		const head = Buffer.alloc(20), bin = Buffer.alloc(8);
		[0x46546c67, 2, 28 + text.length + size, text.length, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4));
		bin.writeUInt32LE(size, 0);
		bin.writeUInt32LE(0x004e4942, 4);
		writeFileSync(file, Buffer.concat([head, text, bin, ...parts]));
		console.log(`${path.basename(file)}: ${((28 + text.length + size) / 1024).toFixed(0)} KB`);
	};
	return { json, view, accessor, write };
}

const tmp = mkdtempSync(path.join(tmpdir(), 'bake-'));
/** `filter`: an ffmpeg filter graph over the image(s). */
export function webp(files, filter, quality, name, alpha) {
	const png = path.join(tmp, `${name}.png`), file = path.join(tmp, `${name}.webp`);
	execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${filter},format=${alpha ? 'rgba' : 'rgb24'}`, '-frames:v', '1', png]);
	if (alpha) bleed(png);
	execFileSync('cwebp', ['-quiet', '-m', '6', '-sharp_yuv', '-q', String(quality), ...(alpha ? ['-exact', '-alpha_q', '80'] : ['-noalpha']), png, '-o', file]);
	return readFileSync(file);
}

/** Continues the visible color under the transparent pixels, so that smaller mipmap levels get no dark edges. The image is square, its size a power of two. */
function bleed(png) {
	const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 }), size = Math.sqrt(raw.length / 4);
	// Each level holds the average color of the four pixels under it, weighted by their opacity.
	const levels = [Float32Array.from(raw, (v, i) => (i % 4 === 3 ? v / 255 : (v * raw[i | 3]) / 255))];
	for (let n = size >> 1; n; n >>= 1) {
		const from = levels.at(-1), to = new Float32Array(n * n * 4);
		for (let i = 0; i < from.length; i++) to[((i >> 2) % (n * 2) >> 1) * 4 + (Math.floor((i >> 2) / (n * 2)) >> 1) * n * 4 + (i & 3)] += from[i] / 4;
		levels.push(to);
	}
	for (let i = 0; i < raw.length; i += 4) {
		if (raw[i + 3] > 200) continue;
		const x = (i >> 2) % size, y = Math.floor((i >> 2) / size);
		for (let l = 0; l < levels.length; l++) {
			const at = ((y >> l) * (size >> l) + (x >> l)) * 4, a = levels[l][at + 3];
			if (a < 0.1) continue;
			for (let k = 0; k < 3; k++) raw[i + k] = levels[l][at + k] / a;
			break;
		}
	}
	execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-i', '-', '-frames:v', '1', png], { input: raw });
}
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

/** An image file of `size`×`size` RGBA pixels, for `webp()`. */
export function pixels(data, size, name) {
	const file = path.join(tmp, `${name}.pam`);
	writeFileSync(file, Buffer.concat([Buffer.from(`P7\nWIDTH ${size}\nHEIGHT ${size}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`), data]));
	return file;
}
