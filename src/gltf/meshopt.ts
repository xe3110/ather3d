// Decoder for glTF's EXT_meshopt_compression and KHR_meshopt_compression: the meshoptimizer vertex
// codec (versions 0 and 1), the index codecs (triangles and sequences), and the octahedral,
// quaternion, exponential and YCoCg color filters, written from the specification. The loader
// imports this module only when a file uses meshopt, so apps whose files don't pay nothing for it.

export type MeshoptMode = 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';
export type MeshoptFilter = 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL' | 'COLOR';
export type MeshoptExtensionName = 'EXT_meshopt_compression' | 'KHR_meshopt_compression';

type Fail = (what: string) => never;

function makeFail(ext: MeshoptExtensionName): Fail {
	return (what: string): never => {
		throw new Error(
			ext === 'KHR_meshopt_compression'
				? `ather3d/gltf: malformed KHR_meshopt_compression data (${what})`
				: `ather3d/gltf: malformed EXT_meshopt_compression data (${what})`,
		);
	};
}

// ---- Vertex codec (v0 = 0xa0, v1 = 0xa1) ----

const BYTE_GROUP = 16;
const TAIL_MIN_V0 = 32;
const TAIL_MIN_V1 = 24;
const BITS_V0 = [0, 2, 4, 8] as const;
const BITS_V1_0 = [0, 1, 2, 4] as const;
const BITS_V1_1 = [1, 2, 4, 8] as const;

function vertexBlockSize(stride: number): number {
	const n = Math.floor(8192 / stride) & ~(BYTE_GROUP - 1);
	return n < 256 ? n : 256;
}

/** Decodes `count` elements of `stride` bytes (format version 0 or 1). */
export function decodeVertexBuffer(
	out: Uint8Array,
	count: number,
	stride: number,
	src: Uint8Array,
	ext: MeshoptExtensionName = 'EXT_meshopt_compression',
): void {
	const fail = makeFail(ext);
	if (stride <= 0 || stride > 256 || stride % 4 !== 0) fail('vertex stride');
	if (src.length < 1) fail('vertex data too short');
	const headerByte = src[0]!;
	const version = headerByte & 0x0f;
	if ((headerByte & 0xf0) !== 0xa0 || version > 1) fail('vertex header');

	const tailSize = stride + (version === 0 ? 0 : stride >> 2);
	const tailPad = Math.max(tailSize, version === 0 ? TAIL_MIN_V0 : TAIL_MIN_V1);
	if (src.length < 1 + tailPad) fail('vertex data too short');

	const tail = src.length - tailSize;
	const last = src.slice(tail, tail + stride);
	const channels = version === 0 ? null : src.subarray(tail + stride, tail + tailSize);
	if (channels) {
		for (let c = 0; c < channels.length; c++) {
			const ch = channels[c]!;
			if ((ch & 3) > 2 || ((ch & 3) !== 2 && (ch >>> 4) !== 0)) fail('vertex channel');
		}
	}

	const blockMax = vertexBlockSize(stride);
	const buf = new Uint8Array(blockMax * 4);
	const end = src.length - tailPad;
	let p = 1;

	for (let offset = 0; offset < count; offset += blockMax) {
		const n = Math.min(blockMax, count - offset);
		const aligned = (n + BYTE_GROUP - 1) & ~(BYTE_GROUP - 1);
		const headerSize = (aligned / BYTE_GROUP + 3) >> 2;
		const ctrlSize = version === 0 ? 0 : stride >> 2;
		if (p + ctrlSize > end) fail('vertex control header');
		const ctrlAt = p;
		p += ctrlSize;

		for (let k = 0; k < stride; k += 4) {
			const ctrlByte = version === 0 ? 0 : src[ctrlAt + (k >> 2)]!;
			for (let j = 0; j < 4; j++) {
				const ctrl = (ctrlByte >> (j * 2)) & 3;
				const dstOff = j * blockMax;
				if (ctrl === 3) {
					if (p + n > end) fail('vertex literal');
					buf.set(src.subarray(p, p + n), dstOff);
					p += n;
				} else if (ctrl === 2) {
					buf.fill(0, dstOff, dstOff + n);
				} else {
					if (p + headerSize > end) fail('vertex block header');
					const header = p;
					p += headerSize;
					const widths = version === 0 ? BITS_V0 : ctrl === 0 ? BITS_V1_0 : BITS_V1_1;
					for (let i = 0; i < aligned; i += BYTE_GROUP) {
						const g = i >> 4;
						const mode = (src[header + (g >> 2)]! >> ((g & 3) * 2)) & 3;
						p = decodeBytesGroup(src, p, end, buf, dstOff + i, widths[mode]!, fail);
					}
				}
			}

			const ch = channels ? channels[k >> 2]! : 0;
			const chMode = ch & 3;
			if (chMode === 0) {
				for (let j = 0; j < 4; j++) {
					let prev = last[k + j]!;
					const base = j * blockMax;
					for (let i = 0; i < n; i++) {
						const v = buf[base + i]!;
						prev = (prev + ((v >> 1) ^ -(v & 1))) & 0xff;
						out[(offset + i) * stride + k + j] = prev;
					}
					last[k + j] = prev;
				}
			} else if (chMode === 1) {
				for (let j = 0; j < 4; j += 2) {
					let prev = last[k + j]! | (last[k + j + 1]! << 8);
					const b0 = j * blockMax;
					const b1 = (j + 1) * blockMax;
					for (let i = 0; i < n; i++) {
						const v = buf[b0 + i]! | (buf[b1 + i]! << 8);
						prev = (prev + ((v >>> 1) ^ -(v & 1))) & 0xffff;
						const dst = (offset + i) * stride + k + j;
						out[dst] = prev & 0xff;
						out[dst + 1] = prev >>> 8;
					}
					last[k + j] = prev & 0xff;
					last[k + j + 1] = prev >>> 8;
				}
			} else {
				const r = ch >>> 4;
				let prev = (last[k]! | (last[k + 1]! << 8) | (last[k + 2]! << 16) | (last[k + 3]! << 24)) >>> 0;
				const b1 = blockMax;
				const b2 = blockMax * 2;
				const b3 = blockMax * 3;
				for (let i = 0; i < n; i++) {
					const v = (buf[i]! | (buf[b1 + i]! << 8) | (buf[b2 + i]! << 16) | (buf[b3 + i]! << 24)) >>> 0;
					const rot = r === 0 ? v : ((v >>> r) | (v << (32 - r))) >>> 0;
					prev = (prev ^ rot) >>> 0;
					const dst = (offset + i) * stride + k;
					out[dst] = prev & 0xff;
					out[dst + 1] = (prev >>> 8) & 0xff;
					out[dst + 2] = (prev >>> 16) & 0xff;
					out[dst + 3] = prev >>> 24;
				}
				last[k] = prev & 0xff;
				last[k + 1] = (prev >>> 8) & 0xff;
				last[k + 2] = (prev >>> 16) & 0xff;
				last[k + 3] = prev >>> 24;
			}
		}
	}
	if (p !== end) fail('vertex data length');
}

function decodeBytesGroup(src: Uint8Array, p: number, end: number, out: Uint8Array, o: number, width: number, fail: Fail): number {
	if (width === 0) {
		out.fill(0, o, o + BYTE_GROUP);
		return p;
	}
	if (width === 8) {
		if (p + BYTE_GROUP > end) fail('vertex group');
		out.set(src.subarray(p, p + BYTE_GROUP), o);
		return p + BYTE_GROUP;
	}
	if (width === 1) {
		// 1-bit sentinel packs 8 flags per byte from LSB to MSB; 1 means read the next full byte.
		let extra = p + 2;
		if (extra > end) fail('vertex group');
		for (let i = 0; i < BYTE_GROUP; i++) {
			const bit = (src[p + (i >> 3)]! >> (i & 7)) & 1;
			if (bit === 1) {
				if (extra >= end) fail('vertex group');
				out[o + i] = src[extra++]!;
			} else {
				out[o + i] = 0;
			}
		}
		return extra;
	}
	// 2 or 4 bits a value, high bits first; the all-ones value means "the next extra byte".
	const packed = (BYTE_GROUP * width) / 8;
	let extra = p + packed;
	if (extra > end) fail('vertex group');
	const escape = (1 << width) - 1;
	for (let i = 0; i < BYTE_GROUP; i++) {
		const byte = src[p + ((i * width) >> 3)]!;
		const enc = (byte >> (8 - width - ((i * width) & 7))) & escape;
		if (enc === escape) {
			if (extra >= end) fail('vertex group');
			out[o + i] = src[extra++]!;
		} else {
			out[o + i] = enc;
		}
	}
	return extra;
}

// ---- Index codecs ----

function readVByte(src: Uint8Array, at: { p: number }): number {
	const lead = src[at.p++]!;
	if (lead < 128) return lead;
	let result = lead & 127;
	let shift = 7;
	for (let i = 0; i < 4; i++) {
		const group = src[at.p++]!;
		result |= (group & 127) << shift;
		shift += 7;
		if (group < 128) break;
	}
	return result >>> 0;
}

/** Decodes a triangle list (`TRIANGLES` mode) of `count` indices into `out`. */
export function decodeIndexBuffer(
	out: Uint16Array | Uint32Array,
	count: number,
	src: Uint8Array,
	ext: MeshoptExtensionName = 'EXT_meshopt_compression',
): void {
	const fail = makeFail(ext);
	if (count % 3 !== 0) fail('index count');
	if (src.length < 1 + count / 3 + 16) fail('index data too short');
	const header = src[0]!;
	const version = header & 0x0f;
	if ((header & 0xf0) !== 0xe0 || version > 1) fail('index header');
	const edgeA = new Uint32Array(16).fill(0xffffffff);
	const edgeB = new Uint32Array(16).fill(0xffffffff);
	const fifo = new Uint32Array(16).fill(0xffffffff);
	let edgeOff = 0;
	let vertOff = 0;
	let next = 0;
	let last = 0;
	const fecmax = version >= 1 ? 13 : 15;
	let code = 1;
	const data = { p: 1 + count / 3 };
	const auxTable = src.length - 16;
	const pushEdge = (a: number, b: number): void => {
		edgeA[edgeOff] = a;
		edgeB[edgeOff] = b;
		edgeOff = (edgeOff + 1) & 15;
	};
	const pushVertex = (v: number, cond = true): void => {
		fifo[vertOff] = v;
		vertOff = (vertOff + (cond ? 1 : 0)) & 15;
	};
	const decodeIndex = (): number => {
		const v = readVByte(src, data);
		last = (last + ((v >>> 1) ^ -(v & 1))) >>> 0;
		return last;
	};
	for (let i = 0; i < count; i += 3) {
		const codetri = src[code++]!;
		let a: number, b: number, c: number;
		if (codetri < 0xf0) {
			const fe = codetri >> 4;
			a = edgeA[(edgeOff - 1 - fe) & 15]!;
			b = edgeB[(edgeOff - 1 - fe) & 15]!;
			const fec = codetri & 15;
			if (fec < fecmax) {
				c = fec === 0 ? next : fifo[(vertOff - 1 - fec) & 15]!;
				if (fec === 0) next++;
				pushVertex(c, fec === 0);
			} else {
				// 13 and 14 are deltas of -1 and +1 from the last explicit index (version 1); 15 is explicit.
				c = last = fec !== 15 ? (last + (fec === 13 ? -1 : 1)) >>> 0 : decodeIndex();
				pushVertex(c);
			}
			pushEdge(c, b);
			pushEdge(a, c);
		} else if (codetri < 0xfe) {
			const aux = src[auxTable + (codetri & 15)]!;
			const feb = aux >> 4;
			const fec = aux & 15;
			a = next++;
			b = feb === 0 ? next : fifo[(vertOff - feb) & 15]!;
			if (feb === 0) next++;
			c = fec === 0 ? next : fifo[(vertOff - fec) & 15]!;
			if (fec === 0) next++;
			pushVertex(a);
			pushVertex(b, feb === 0);
			pushVertex(c, fec === 0);
			pushEdge(b, a);
			pushEdge(c, b);
			pushEdge(a, c);
		} else {
			const aux = src[data.p++]!;
			const fea = codetri === 0xfe ? 0 : 15;
			const feb = aux >> 4;
			const fec = aux & 15;
			// An aux byte of 0 here (never in the table) restarts the "next new vertex" counter.
			if (aux === 0) next = 0;
			a = fea === 0 ? next++ : 0;
			b = feb === 0 ? next++ : fifo[(vertOff - feb) & 15]!;
			c = fec === 0 ? next++ : fifo[(vertOff - fec) & 15]!;
			if (fea === 15) a = decodeIndex();
			if (feb === 15) b = decodeIndex();
			if (fec === 15) c = decodeIndex();
			pushVertex(a);
			pushVertex(b, feb === 0 || feb === 15);
			pushVertex(c, fec === 0 || fec === 15);
			pushEdge(b, a);
			pushEdge(c, b);
			pushEdge(a, c);
		}
		out[i] = a;
		out[i + 1] = b;
		out[i + 2] = c;
	}
	if (data.p !== auxTable) fail('index data length');
}

/** Decodes an index sequence (`INDICES` mode) of `count` indices into `out`. */
export function decodeIndexSequence(
	out: Uint16Array | Uint32Array,
	count: number,
	src: Uint8Array,
	ext: MeshoptExtensionName = 'EXT_meshopt_compression',
): void {
	const fail = makeFail(ext);
	if (src.length < 1 + count + 4) fail('index sequence too short');
	const header = src[0]!;
	if ((header & 0xf0) !== 0xd0 || (header & 0x0f) > 1) fail('index sequence header');
	const data = { p: 1 };
	const end = src.length - 4;
	const last = [0, 0];
	for (let i = 0; i < count; i++) {
		const v = readVByte(src, data);
		const which = v & 1;
		const d = v >>> 1;
		const index = (last[which]! + ((d >>> 1) ^ -(d & 1))) >>> 0;
		last[which] = index;
		out[i] = index;
	}
	if (data.p !== end) fail('index sequence length');
}

// ---- Filters (applied in place to decoded vertex data) ----

function round(x: number): number {
	return Math.trunc(x + (x >= 0 ? 0.5 : -0.5));
}

function octahedral(bytes: Uint8Array, count: number, stride: number, fail: Fail): void {
	if (stride === 4) {
		const d = new Int8Array(bytes.buffer, bytes.byteOffset, count * 4);
		octahedralInts(d, count, 127);
	} else if (stride === 8) {
		const d = new Int16Array(bytes.buffer, bytes.byteOffset, count * 4);
		octahedralInts(d, count, 32767);
	} else fail('octahedral stride');
}

function octahedralInts(d: Int8Array | Int16Array, count: number, max: number): void {
	for (let i = 0; i < count; i++) {
		let x = d[i * 4]!;
		let y = d[i * 4 + 1]!;
		const z = d[i * 4 + 2]! - Math.abs(x) - Math.abs(y);
		// Points with z < 0 were folded over the diagonals; unfold them toward the axes.
		const t = Math.max(-z, 0);
		x -= x >= 0 ? t : -t;
		y -= y >= 0 ? t : -t;
		const s = max / Math.hypot(x, y, z);
		d[i * 4] = round(x * s);
		d[i * 4 + 1] = round(y * s);
		d[i * 4 + 2] = round(z * s);
	}
}

function quaternion(bytes: Uint8Array, count: number, stride: number, fail: Fail): void {
	if (stride !== 8) fail('quaternion stride');
	const d = new Int16Array(bytes.buffer, bytes.byteOffset, count * 4);
	const scale = Math.SQRT1_2;
	for (let i = 0; i < count; i++) {
		const sf = d[i * 4 + 3]! | 3;
		const ss = scale / sf;
		const x = d[i * 4]! * ss;
		const y = d[i * 4 + 1]! * ss;
		const z = d[i * 4 + 2]! * ss;
		const w = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z));
		const qc = d[i * 4 + 3]! & 3;
		d[i * 4 + ((qc + 1) & 3)] = round(x * 32767);
		d[i * 4 + ((qc + 2) & 3)] = round(y * 32767);
		d[i * 4 + ((qc + 3) & 3)] = round(z * 32767);
		d[i * 4 + qc] = round(w * 32767);
	}
}

function exponential(bytes: Uint8Array, count: number, stride: number, fail: Fail): void {
	if (stride % 4 !== 0) fail('exponential stride');
	const n = (count * stride) / 4;
	const ints = new Int32Array(bytes.buffer, bytes.byteOffset, n);
	const floats = new Float32Array(bytes.buffer, bytes.byteOffset, n);
	for (let i = 0; i < n; i++) {
		const v = ints[i]!;
		const e = v >> 24;
		const m = (v << 8) >> 8;
		floats[i] = 2 ** e * m;
	}
}

/** YCoCg + variable-precision alpha color filter (`KHR_meshopt_compression` Filter 4). */
function color(bytes: Uint8Array, count: number, stride: number, fail: Fail): void {
	if (stride === 4) {
		const u = new Uint8Array(bytes.buffer, bytes.byteOffset, count * 4);
		const s = new Int8Array(bytes.buffer, bytes.byteOffset, count * 4);
		colorInts(u, s, count, 255);
	} else if (stride === 8) {
		const u = new Uint16Array(bytes.buffer, bytes.byteOffset, count * 4);
		const s = new Int16Array(bytes.buffer, bytes.byteOffset, count * 4);
		colorInts(u, s, count, 65535);
	} else fail('color stride');
}

function colorInts(u: Uint8Array | Uint16Array, s: Int8Array | Int16Array, count: number, max: number): void {
	for (let i = 0; i < count; i++) {
		const c3 = u[i * 4 + 3]!;
		const as = c3 === 0 ? 1 : (1 << (32 - Math.clz32(c3))) - 1;
		const y = u[i * 4]!;
		const co = s[i * 4 + 1]!;
		const cg = s[i * 4 + 2]!;
		const r = y + co - cg;
		const g = y + cg;
		const b = y - co - cg;
		let a = c3 & (as >> 1);
		a = (a << 1) | (a & 1);
		const ss = max / as;
		u[i * 4] = Math.min(max, Math.max(0, round(r * ss)));
		u[i * 4 + 1] = Math.min(max, Math.max(0, round(g * ss)));
		u[i * 4 + 2] = Math.min(max, Math.max(0, round(b * ss)));
		u[i * 4 + 3] = Math.min(max, Math.max(0, round(a * ss)));
	}
}

/**
 * Decodes one `EXT_meshopt_compression` or `KHR_meshopt_compression` buffer view: `count` elements
 * of `stride` bytes, as the extension's `mode` and `filter` say. Returns the uncompressed bytes.
 */
export function decodeMeshopt(
	src: Uint8Array,
	count: number,
	stride: number,
	mode: MeshoptMode,
	filter: MeshoptFilter = 'NONE',
	ext: MeshoptExtensionName = 'EXT_meshopt_compression',
): Uint8Array {
	const fail = makeFail(ext);
	// 4-byte aligned so the filters can view it as 16- and 32-bit numbers.
	const out = new Uint8Array(new ArrayBuffer(Math.ceil((count * stride) / 4) * 4), 0, count * stride);
	if (mode === 'ATTRIBUTES') {
		decodeVertexBuffer(out, count, stride, src, ext);
		if (filter === 'OCTAHEDRAL') octahedral(out, count, stride, fail);
		else if (filter === 'QUATERNION') quaternion(out, count, stride, fail);
		else if (filter === 'EXPONENTIAL') exponential(out, count, stride, fail);
		else if (filter === 'COLOR') color(out, count, stride, fail);
		else if (filter !== 'NONE') fail(`filter ${filter}`);
	} else {
		if (filter !== 'NONE') fail(`filter ${filter}`);
		if (stride !== 2 && stride !== 4) fail('index stride');
		const view = stride === 2 ? new Uint16Array(out.buffer, 0, count) : new Uint32Array(out.buffer, 0, count);
		if (mode === 'TRIANGLES') decodeIndexBuffer(view, count, src, ext);
		else if (mode === 'INDICES') decodeIndexSequence(view, count, src, ext);
		else fail(`mode ${mode}`);
	}
	return out;
}
