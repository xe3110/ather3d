// STL models: binary and text, with the colors some programs store in binary ones. An STL file is one mesh without a
// material, so it loads as geometry.
import type { GeometryData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Reads an STL file, binary or text, into geometry with flat faces. Many are Z-up and in millimeters: turn and scale
 * the node to suit. Colored ones (Magics' `COLOR=` header) get vertex colors, for a material with `vertexColors: true`.
 */
export function parseSTL(data: ArrayBuffer | Uint8Array | string): GeometryData {
	let positions: Float32Array, stored: Float32Array, colors: Float32Array | undefined;
	const bytes = typeof data === 'string' ? null : data instanceof Uint8Array ? data : new Uint8Array(data);
	const view = bytes && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const faces = view && view.byteLength >= 84 ? view.getUint32(80, true) : -1;
	// Its length tells a binary file: some start with "solid", as text ones do. A few have bytes to spare at the end.
	const text = !bytes ? (data as string) : faces >= 0 && 84 + faces * 50 === bytes.length ? null : new TextDecoder().decode(bytes);
	if (view && (text === null || !/^\s*solid[\s\S]*facet/.test(text.slice(0, 4096)))) {
		if (faces < 0 || 84 + faces * 50 > view.byteLength) throw new Error('ather3d: not an STL file, or one cut short');
		positions = new Float32Array(faces * 9);
		stored = new Float32Array(faces * 3);
		const header = String.fromCharCode(...bytes!.subarray(0, 80)), at = header.indexOf('COLOR=');
		const base = at >= 0 && at <= 70 ? [0, 1, 2].map((k) => linear(bytes![at + 6 + k]! / 255)) : null;
		if (base) colors = new Float32Array(faces * 12).fill(1);
		for (let f = 0, o = 84; f < faces; f++, o += 50) {
			for (let k = 0; k < 3; k++) stored[f * 3 + k] = view.getFloat32(o + k * 4, true);
			for (let k = 0; k < 9; k++) positions[f * 9 + k] = view.getFloat32(o + 12 + k * 4, true);
			// 5 bits each of red, green and blue, unless the top bit says to use the header's color.
			const own = view.getUint16(o + 48, true);
			if (colors) for (let v = 0; v < 3; v++) colors.set(own & 0x8000 ? base! : [0, 5, 10].map((s) => linear(((own >> s) & 31) / 31)), (f * 3 + v) * 4);
		}
	} else {
		const p: number[] = [], n: number[] = [];
		for (const [, word, x, y, z] of (text ?? '').matchAll(/\b(normal|vertex)\s+(\S+)\s+(\S+)\s+(\S+)/g)) (word === 'normal' ? n : p).push(+x!, +y!, +z!);
		if (!p.length || p.length % 9) throw new Error('ather3d: not an STL file, or one cut short');
		positions = new Float32Array(p);
		stored = new Float32Array(n);
	}
	// Normals from the corners: files often leave theirs zero, or wrong. A face without area keeps the file's.
	const count = positions.length / 3, normals = new Float32Array(count * 3);
	for (let f = 0; f < count / 3; f++) {
		const p = positions.subarray(f * 9, f * 9 + 9);
		const ux = p[3]! - p[0]!, uy = p[4]! - p[1]!, uz = p[5]! - p[2]!, vx = p[6]! - p[0]!, vy = p[7]! - p[1]!, vz = p[8]! - p[2]!;
		const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], len = Math.hypot(...n);
		for (let k = 0; k < 9; k++) normals[f * 9 + k] = len > 0 ? n[k % 3]! / len : stored[f * 3 + (k % 3)] || +(k % 3 === 2);
	}
	return {
		positions,
		normals,
		...(colors ? { colors } : {}),
		indices: new (count > 65535 ? Uint32Array : Uint16Array)(Array.from({ length: count }, (_, i) => i)),
		bounds: computeAABBFromPositions(positions),
	};
}

/** Fetches and reads an STL file. */
export async function loadSTL(url: string | URL, options: { readonly signal?: AbortSignal } = {}): Promise<GeometryData> {
	const response = await fetch(url, options);
	if (!response.ok) throw new Error(`ather3d: ${url} answered ${response.status}`);
	return parseSTL(await response.arrayBuffer());
}
