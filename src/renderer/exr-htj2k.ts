import { registerEXRCodec, type EXRBlock, type EXRChannel } from './exr.ts';

// OpenEXR 3.5's HTJ2K256, HTJ2K32 and LJ2K compressions: each chunk is a JPEG 2000 Part 15 (High-Throughput)
// codestream, as OpenJPH writes it, after a small header mapping its components to the chunk's channels. This
// decodes what OpenEXR writes: one tile, one quality layer, one precinct a resolution, the HT cleanup pass.

const fail = (why: string): never => {
	throw new Error(`ather3d: decodeEXR: ${why}`);
};
const f32 = Math.fround;

// ---- The HT block decoder's tables ----

/**
 * The codewords of ITU-T T.814's two VLC tables (initial and later quad rows), as OpenJPH lists them: per context,
 * how many; then each as 4 base-64 digits holding rho, u_off, e_k, e_1, the codeword and its length.
 */
const VLC: ReadonlyArray<readonly [readonly number[], string]> = [
	[[49, 44, 45, 62, 45, 66, 63, 70], 'BAMQxI+dCAAMSR+fDAiUTR+ezJ+cEAEMUimYFAcUViGZ1KecGAGYWAefHAedXReeXBaYIAIMYE7ZJA6YZAaZKACUaErZaVufLAud7Iue7ASYMA8UcmvccmqYcGLZNAOf9IOd9iOe9GPcOA2feRWeeFLYen2dPA2e/M3c/VXf/nXd/HzZf3mffXyY/vWc/nSZ/PmdAAAIBAcQxI+cCAMQSR2ZDA2YTA6ZEAUQUiWZFAWYVimZ1K+fGAmYWAGZHA+dXR+eXBGYIAEQYE7YJAaZZAaYKAqZaErYaVefLAed7Iee7AiYMACUcELZcmKYNAec9Iuc9iyZ9GvfOAudeRueeFzYenOfPAOc/FTZfEPdfVSYfniZ/POeAAAIBAcQxI2YCAMQSR+dDAWZzImZzR+fEAUQUiWYFACU1qed1KmY1iGZGAGYWA+eHA+cXRef3JiY3judIAEQYEfeJA6ZZA6YKAaZaAaYLAecbRufbBqZMAqYciKZcGveNAucdELYdmyZ9OOfOAOdeR2feByYPAOe/PSZ/ISY/ROc/jiZ/H3dAAAMBAIQxI6ZCAYUSReeDA6YzIKYzR+fEAsUUiaZFAMU1q0U1KaY1iqZGA+dWi+eWT+cHAefXzedXjqY3buf3LKZ3TecIAUUYEPcJAyZ5Iud5EveKAyYaETZaVucLAOf7NOd7IOe7RSY7F3fMAiZciiYcG3dNA2e9M3c9uWd9OCZ9mXf9mCY9GXeOAWcenmfeimceG9ZeXmdPAmefVdY/NHf/nHc/HlUf3Gd/v8Y/nEU/fGe/P4U/XcZAAAIBAcQxI+dCAMQSR2YDAWZTR6ZzJ+fEAUQUi+eFAWYVAmZGAmYWAGZHA+cXiefXCGYIAEQYE7YJAiYZAufKACUaVfdaVaZaFbYLAee7VecbAqZMAqYcELZcmudNAue9IOc9AKYOAuceiyZeGzYeXOfPAOd/MPe/MSZ/z2f/TSY/FjZ/n2dAAAMBA0UxI+fCAUUSR6YDAaZzZ+ezRyZzJ+dEAkUUi+cFAaYViqZ1KefGAqYWRKZWjedHAeeXzueXjKY3bec3Tuf3LudIAEUYEzYJAMZZEvc5MOfKA4UaVTZaVSYaFjZLAOd7MPc7EjY7dOe7VCZ7N2fMACYcE9Zcm2dNA2e9MXf9E9Y9u2c9mcZ9OWdOAWeezWceXndeXcYennfeHtZenmePAmc/7Ge/zsY/rGf/nHd/nYU/OHc/X7d/HpU/f6f/XIU/PMYAAAMBAIQxIGYCAYUSRaYDA0UzZ6ZzJ6YzRaZEAUUUi+dFAqZ1IqY1i+fGAKZWR+eWj+cHAefXzeeXjKY3bed3LsZ3TufIAkUYEfcJAyZ5Iud5EveKAyYaRSZaFvcLAOf7MPe7MSY7VPd7ViZ7F3fMAiYcmPccGDZcm2dNA2e9qmd9iCYdG3c9OWfOAWdeXWeeRWcennfeH9ZenmePAmcfz8YfXdZ/fcY/XEU/NHf/ntY/HNY/vGd/P4U/nMZAAkUBAKYxI+fCAyZSR+dDA+ezZ+czRefzJedEAeeUiecFAue1IyY1iufGAudWASZHAucXzOf3bOd3TOe3r2c3LSY3jOcIA2fYE3dJA2eZAiZKAmeaRiYaFXfLAWd7MXe7dWc7Nmf7Vnd7VCZ7FncMAGfcEHdcmGeNAGc9M7f9u6e9OCY9m7d9m8Z9G7cOAafezadeXbceX8YenbeeHdYenqfPAqc//NU/vrd//qe/v0U/fLd/fUU/PdZ/PAQ/3Lf/3sZ/XFU/XYQ/ntY/HJQ/nQQ'],
	[[34, 33, 39, 51, 36, 48, 59, 58], 'BAAMxIOZCAMMSRuYDAaUTA2ZEAEMUiOYFAqUVAWZGACUWA+fHA+cXA2YIAIMYELUJAyUZAmYKASUaEXYaV+dLA+ebAmZMAiUcEHZcmefNAecdAGYOAedeieeeC6ZPAuf/Iud/A6YAAAEBAKQxI+fCASQSR+cDA6UzI+dzR+eEAaUUiudFAGYVAefGAedWAeeHAecXAufIACQYEvcJAWYZAueKAmZaAOfLAOdbAWdMAmYcAOeNAOcdA2fOA2deA2ePA2cfiWffCGZAAAEBASQxI+fCACQSRGZDA6ZTR+dzJ+cEAqUUi+eFAGYVAefGAedWAeeHAecXAucIAKUYEvfJAudZAueKA6YaV3faVaZaFPfLAOd7VOebAOcMAaYcA2dNA2edA2cOAWfeiWdeCWePAWcfimf/Kmd/Tme/HncAAAIBAUQxIWYCAEQSRGZDAcUzZ+fzRmZzJmYEAsUUi+dFAGY1I6Z1i+cGA6YWA+eHAaZXied3K8Y3TefIAMUYEfeJAaYZAqZKAqYaRKZaFfcLAKYbEzZ7duc7VyY7NufMASZcASYNAuddiuedCiZOAOfeiOdeGPeeXWfPAiYfzOc/b2f/X3d/XCZ/HDYfF3e/v2c/P8Z/nWdAAAEBAaUxI+fCAqUSR+dDA+eTAefEASQUiGZFAmZVA+cGAmYWAedHAeeXAueIACQYEfcJAufZAudKA6YaAucLAOfbAWfMAKUcmPdcGPecmOcNA2fdA2dOA2eeR2ceBGYPAWd/IWe/RWc/B6ZAAAIBA8UxI2ZCAUUSR+dDA2YTAWYEAEQUiWZFAcUVimZ1K+fGAmYWAefHAGZXR+eXBqYIAsUYEHYJA6ZZA+cKA6YaAaZLAaY7Iee7AqZMAMUciKZcGfdNAKY9Iuf9iyZ9GfcOAyYeRueeFDYenudPA0U/Mvc/uOf/fOc/PSZ/zOd/nTY/niZ/XPe/HjY/XCZAAAMBAEQxIGYCAYQSR6ZDA6YTRaYzJ+fEAIQUiaZFAUUViqZ1KedGAqYWR+dWj+eHAKZXRSZ3J+c3jefIAsUYELYJAyZZAyYKAMUaVfcaVSYaFfeLAcY7VufbRudbFve7NOeMA0UcmvccGPfcmOdNAiZ9mOcdi2fdG3d9OWdOAiYen2eei2ceXXfeHDZeXmdPACY/ZWe/zWc/Xnf/X8Z/Nne/nHf/H9Y/vmc/ncZ/PGdAAIQBAmZxImYCAGZSR+fDAGYzI+dzRefEAaZUi+eFAsU1I6Z1i+cGA6YWAufHAMU3jedXiee3bec3LaY3TueIAqZYEvdJAqYZAOdKAKZaASZLA0U7Nuc7IOf7RKY7F3fMAyZcAyYNAYU9OOe9IOc9iSY9G3cOAiZeX2deR2eeF9ZenWcPAAM//Xf//Wd/fXe/fiY/zCZ/XDY/XUU/N9Y/ndY/HlU/vcZ/PEU/n4U'],
];
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface Tables {
	/** By context × 128 + the next 7 bits: e_k << 12 | e_1 << 8 | rho << 4 | u_off << 3 | codeword length. */
	readonly vlc: [Uint16Array, Uint16Array];
	/** By u_off pair (and, in the initial row, a MEL event) × 64 + the next 6 bits: UVLC prefixes and lengths. */
	readonly uvlc: [Uint16Array, Uint16Array];
	readonly bias: Uint8Array;
}
let tables: Tables | undefined;

function makeTables(): Tables {
	const vlc = VLC.map(([counts, s]) => {
		const t = new Uint16Array(1024);
		let e = 0;
		counts.forEach((n, cq) => {
			for (let k = 0; k < n; k++, e++) {
				let v = 0;
				for (let j = 0; j < 4; j++) v |= DIGITS.indexOf(s[e * 4 + j]!) << (6 * j);
				const len = v >> 20, cwd = (v >> 13) & 127;
				const code = ((v & 15) << 4) | (((v >> 4) & 1) << 3) | (((v >> 5) & 15) << 12) | (((v >> 9) & 15) << 8) | len;
				for (let i = cwd; i < 128; i += 1 << len) t[(cq << 7) | i] = code;
			}
		});
		return t;
	}) as [Uint16Array, Uint16Array];
	// Prefix codewords "1", "01", "001", "000": length | suffix length << 2 | u_pfx << 5.
	const dec = [3 | (5 << 2) | (5 << 5), 1 | (1 << 5), 2 | (2 << 5), 1 | (1 << 5), 3 | (1 << 2) | (3 << 5), 1 | (1 << 5), 2 | (2 << 5), 1 | (1 << 5)];
	const pack = (prefix: number, suffix: number, s0: number, u0: number, u1: number): number => prefix | (suffix << 3) | (s0 << 7) | (u0 << 10) | (u1 << 13);
	const u0t = new Uint16Array(320), u1t = new Uint16Array(256), bias = new Uint8Array(320);
	for (let i = 0; i < 320; i++) {
		const mode = i >> 6;
		let v = i & 63;
		if (mode === 1 || mode === 2) {
			const d = dec[v & 7]!;
			const e = pack(d & 3, (d >> 2) & 7, mode === 1 ? (d >> 2) & 7 : 0, mode === 1 ? d >> 5 : 0, mode === 1 ? 0 : d >> 5);
			u0t[i] = e;
			u1t[i] = e;
		} else if (mode >= 3) {
			const d0 = dec[v & 7]!;
			v >>= d0 & 3;
			const d1 = dec[v & 7]!;
			const both = pack((d0 & 3) + (d1 & 3), ((d0 >> 2) & 7) + ((d1 >> 2) & 7), (d0 >> 2) & 7, d0 >> 5, d1 >> 5);
			if (mode === 3) {
				u1t[i] = both;
				if ((d0 & 3) === 3) {
					u0t[i] = pack(4, (d0 >> 2) & 7, (d0 >> 2) & 7, d0 >> 5, (v & 1) + 1);
					bias[i] = 4;
				} else u0t[i] = both;
			} else {
				u0t[i] = pack((d0 & 3) + (d1 & 3), ((d0 >> 2) & 7) + ((d1 >> 2) & 7), (d0 >> 2) & 7, (d0 >> 5) + 2, (d1 >> 5) + 2);
				bias[i] = 10;
			}
		}
	}
	return { vlc, uvlc: [u0t, u1t], bias };
}

// ---- Bit readers of the cleanup pass ----

/** MEL: read forward, most significant bit first; a byte after 0xFF holds 7 bits. Past its end it reads 1s. */
class Mel {
	private pos: number;
	private readonly end: number;
	private byte = 0;
	private left = 0;
	private stuffed = false;
	private k = 0;
	private readonly d: Uint8Array;
	constructor(d: Uint8Array, start: number, end: number) {
		this.d = d;
		this.pos = start;
		this.end = end;
	}
	private bit(): number {
		if (!this.left) {
			let v = this.pos < this.end ? this.d[this.pos]! : 0xff;
			// Its last byte is shared with the VLC segment's length field.
			if (this.pos === this.end - 1) v |= 15;
			this.pos++;
			this.left = this.stuffed ? 7 : 8;
			this.stuffed = v === 0xff;
			this.byte = v;
		}
		return (this.byte >> --this.left) & 1;
	}
	/** The next run, as OpenJPH keeps it: zeros × 2, + 1 if a one ends it (else zeros − 1, × 2). */
	run(): number {
		const e = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 5][this.k]!;
		if (this.bit()) {
			this.k = Math.min(this.k + 1, 12);
			return ((1 << e) - 1) << 1;
		}
		let r = 0;
		for (let i = 0; i < e; i++) r = (r << 1) | this.bit();
		this.k = Math.max(this.k - 1, 0);
		return (r << 1) + 1;
	}
}

/** A bitstream read least significant bit first, forward (MagSgn) or backward (VLC), with its stuffing rule. */
class Bits {
	private buf = 0;
	private n = 0;
	private stuffed: boolean;
	private readonly d: Uint8Array;
	private pos: number;
	private readonly stop: number;
	private readonly step: 1 | -1;
	/** What it reads past its end. */
	private readonly pad: number;
	constructor(d: Uint8Array, pos: number, stop: number, step: 1 | -1, pad: number, stuffed: boolean) {
		this.d = d;
		this.pos = pos;
		this.stop = stop;
		this.step = step;
		this.pad = pad;
		this.stuffed = stuffed;
	}
	/** Puts in `v`'s low `bits` bits (the first of the VLC segment is a half byte). */
	put(v: number, bits: number): void {
		this.buf = (this.buf | (v << this.n)) >>> 0;
		this.n += bits;
	}
	private fill(): void {
		while (this.n <= 24) {
			const inside = this.step > 0 ? this.pos < this.stop : this.pos >= this.stop;
			let v = inside ? this.d[this.pos]! : this.pad;
			if (inside) this.pos += this.step;
			let bits = 8;
			if (this.step > 0) {
				if (this.stuffed) bits = 7;
				this.stuffed = v === 0xff;
			} else {
				if (this.stuffed && (v & 0x7f) === 0x7f) bits = 7;
				this.stuffed = v > 0x8f;
			}
			if (bits === 7) v &= 0x7f;
			this.put(v, bits);
		}
	}
	peek(k: number): number {
		this.fill();
		return this.buf & ((1 << k) - 1);
	}
	skip(k: number): void {
		this.buf >>>= k;
		this.n -= k;
	}
	read(k: number): number {
		if (k > 24) {
			const lo = this.read(24);
			return lo + this.read(k - 24) * 2 ** 24;
		}
		const v = this.peek(k);
		this.skip(k);
		return v;
	}
}

const log2 = (v: number): number => (v < 2 ** 32 ? 31 - Math.clz32(v) : 63 - Math.clz32(Math.floor(v / 2 ** 32)));

/**
 * Decodes one code-block's cleanup pass (OpenJPH's `ojph_decode_codeblock`), into `out` (w × h, row-major) as
 * sign × (2μ + 0.5) × 2, unscaled: 0 for insignificant samples, else ±(v + 2) with v = 2(μ − 1) + 1.
 */
function decodeBlock(d: Uint8Array, at: number, lcup: number, mmsb: number, w: number, h: number, out: Float64Array): void {
	const t = (tables ??= makeTables());
	if (lcup < 2) fail('bad HTJ2K code-block');
	const scup = (d[at + lcup - 1]! << 4) + (d[at + lcup - 2]! & 15);
	if (scup < 2 || scup > lcup || scup > 4079) fail('bad HTJ2K code-block');
	const qw = (w + 1) >> 1;
	const sstr = ((w + 2 + 7) & ~7);
	const rows = (h + 1) >> 1;
	const s = new Uint16Array(sstr * (rows + 1));
	const mel = new Mel(d, at + lcup - scup, at + lcup - 1);
	const first = d[at + lcup - 2]!;
	const vlc = new Bits(d, at + lcup - 3, at + lcup - scup, -1, 0, (first | 15) > 0x8f);
	const nibble = first >> 4, short = (nibble & 7) === 7;
	vlc.put(short ? nibble & 7 : nibble, short ? 3 : 4);
	let run = mel.run();
	const mel1 = (): boolean => {
		run -= 2;
		const one = run === -1;
		if (run < 0) run = mel.run();
		return one;
	};
	// Step 1: VLC and MEL give each quad its significance pattern, EMB bits and exponent bound u.
	for (let y = 0; y < h; y += 2) {
		const row = (y >> 1) * sstr;
		const tv = t.vlc[y ? 1 : 0];
		let cq = 0;
		for (let x = 0, sp = row; x < w; sp += 4) {
			if (y) cq |= ((s[sp - sstr]! & 0xa0) << 2) | ((s[sp + 2 - sstr]! & 0x20) << 4);
			let t0 = tv[cq + vlc.peek(7)]!;
			if (cq === 0 && !mel1()) t0 = 0;
			s[sp] = t0;
			x += 2;
			if (y) cq = ((t0 & 0x40) << 2) | ((t0 & 0x80) << 1) | (s[sp - sstr]! & 0x80) | ((s[sp + 2 - sstr]! & 0xa0) << 2) | ((s[sp + 4 - sstr]! & 0x20) << 4);
			else cq = ((t0 & 0x10) << 3) | ((t0 & 0xe0) << 2);
			vlc.skip(t0 & 7);
			let t1 = tv[cq + vlc.peek(7)]!;
			if (cq === 0 && x < w && !mel1()) t1 = 0;
			if (x >= w) t1 = 0;
			s[sp + 2] = t1;
			x += 2;
			if (y) cq = ((t1 & 0x40) << 2) | ((t1 & 0x80) << 1) | (s[sp + 2 - sstr]! & 0x80);
			else cq = ((t1 & 0x10) << 3) | ((t1 & 0xe0) << 2);
			vlc.skip(t1 & 7);
			let mode = ((t0 & 8) << 3) | ((t1 & 8) << 4);
			if (!y && mode === 0xc0 && mel1()) mode += 0x40;
			const idx = mode + vlc.peek(6);
			let e = t.uvlc[y ? 1 : 0][idx]!;
			const b = y ? 0 : t.bias[idx]!;
			vlc.skip(e & 7);
			e >>= 3;
			let len = e & 15;
			const suffix = vlc.peek(len);
			vlc.skip(len);
			e >>= 4;
			len = e & 7;
			e >>= 3;
			let u0 = (e & 7) + (suffix & ((1 << len) - 1)), u1 = (e >> 3) + (suffix >> len);
			if (u0 - (b & 3) > 32) u0 += vlc.read(4) << 2;
			if (u1 - (b >> 2) > 32) u1 += vlc.read(4) << 2;
			// In the initial row κ is 1.
			s[sp + 1] = u0 + (y ? 0 : 1);
			s[sp + 3] = u1 + (y ? 0 : 1);
		}
		s[row + 2 * qw] = s[row + 2 * qw + 1] = 0;
	}
	// Step 2: MagSgn gives the significant samples' magnitude bits and signs.
	const ms = new Bits(d, at, at + lcup - scup, 1, 0xff, false);
	const vn = new Float64Array(qw + 2);
	const limit = mmsb + 2;
	for (let y = 0; y < h; y += 2) {
		let sp = (y >> 1) * sstr, vp = 0, prev = 0;
		for (let x = 0; x < w; sp += 2, vp++) {
			const inf = s[sp]!;
			let U = s[sp + 1]!;
			if (y) {
				let gamma = inf & 0xf0;
				gamma &= gamma - 0x10;
				U += gamma ? log2(Math.max(vn[vp]!, vn[vp + 1]!, 2)) : 1;
			}
			if (U > limit) fail('bad HTJ2K code-block');
			let v = 0;
			for (let bit = 0; bit < 4; bit++) {
				if (bit === 2 && x + 1 >= w) break;
				let val = 0;
				v = 0;
				if (inf & (1 << (4 + bit))) {
					const m = U - ((inf >> (12 + bit)) & 1);
					// The first bit is the sign; in v it becomes the bin's centre, with e_1 as the top bit.
					const sign = ms.peek(1);
					const bits = ms.read(m);
					v = m ? bits - sign + 1 + ((inf >> (8 + bit)) & 1) * 2 ** m : 1;
					val = sign ? -(v + 2) : v + 2;
				}
				const yy = y + (bit & 1), xx = x + (bit >> 1);
				if (yy < h) out[yy * w + xx] = val;
				if (bit === 1) {
					vn[vp] = Math.max(prev, v);
					prev = 0;
				} else if (bit === 3) prev = v;
			}
			x += 2;
			if (x >= w) {
				vp++;
				break;
			}
		}
		vn[vp] = prev;
	}
}

// ---- Codestream structure ----

interface Component {
	/** Bit depth and signedness (SIZ), sub-sampling. */
	readonly depth: number;
	readonly signed: boolean;
	readonly xr: number;
	readonly yr: number;
	/** COD or COC: decompositions, log2 code-block size, reversible (5/3) wavelet, precinct sizes. */
	levels: number;
	cbw: number;
	cbh: number;
	reversible: boolean;
	precincts: number[] | undefined;
	/** QCD or QCC: guard bits and per-subband exponents (and mantissas). */
	quant: { guard: number; style: number; steps: number[] } | undefined;
	nlt: NLT | undefined;
}

interface NLT {
	readonly depth: number;
	readonly signed: boolean;
	readonly type: number;
	readonly lut?: { readonly min: number; readonly max: number; readonly delta: number; readonly inv: number; readonly points: Float32Array };
}

/** Packet-header bits: most significant first; a byte after 0xFF holds 7. */
class HeaderBits {
	private byte = 0;
	private left = 0;
	private stuffed = false;
	private readonly d: Uint8Array;
	pos: number;
	private readonly end: number;
	constructor(d: Uint8Array, pos: number, end: number) {
		this.d = d;
		this.pos = pos;
		this.end = end;
	}
	bit(): number {
		if (!this.left) {
			this.byte = this.pos < this.end ? this.d[this.pos++]! : fail('HTJ2K packet ends early');
			this.left = this.stuffed ? 7 : 8;
			this.stuffed = this.byte === 0xff;
		}
		return (this.byte >> --this.left) & 1;
	}
	bits(n: number): number {
		let v = 0;
		for (let i = 0; i < n; i++) v = v * 2 + this.bit();
		return v;
	}
	/** Ends the header on a byte boundary. */
	end_(): void {
		if (this.stuffed) this.pos++;
		this.left = 0;
		this.stuffed = false;
	}
}

/** A subband: its size, code-block grid and coefficients. */
interface Band {
	readonly w: number;
	readonly h: number;
	/** Index into the gain table: 0 LL, 1 HL, 2 LH, 3 HH. */
	readonly kind: number;
	readonly kmax: number;
	readonly delta: number;
	readonly data: Float64Array;
}

const log2ceil = (x: number): number => (x <= 1 ? 0 : 32 - Math.clz32(x - 1));

/** Tag tree decoding for one packet of a single-layer codestream (OpenJPH's precinct::parse). */
function readPacket(hb: HeaderBits, bands: readonly Band[], cbw: number, cbh: number, blocks: Array<Array<[number, number, number]>>): void {
	// The first bit says whether the packet has anything.
	let seen = false;
	for (const [bi, band] of bands.entries()) {
		if (!band.w || !band.h) continue;
		const nw = Math.ceil(band.w / cbw), nh = Math.ceil(band.h / cbh);
		if (!seen) {
			seen = true;
			if (!hb.bit()) break;
		}
		const levels = 1 + Math.max(log2ceil(nw), log2ceil(nh));
		const sizes = Array.from({ length: levels + 1 }, (_, l) => [Math.ceil(nw / 2 ** l), Math.ceil(nh / 2 ** l)] as const);
		const tree = (): Uint8Array[] => sizes.map(([a, b]) => new Uint8Array(a * b));
		const inc = tree(), incSet = tree(), msb = tree(), msbSet = tree();
		const at = (l: number, x: number, y: number): number => (x >> l) + (y >> l) * sizes[l]![0];
		for (let y = 0; y < nh; y++) {
			for (let x = 0; x < nw; x++) {
				let skip = false;
				for (let l = levels - 1; l >= 0; l--) {
					const i = at(l, x, y);
					if (inc[l]![i] === 1) {
						skip = true;
						break;
					}
					if (!incSet[l]![i]) {
						const bit = hb.bit();
						inc[l]![i] = 1 - bit;
						incSet[l]![i] = 1;
						if (!bit) {
							skip = true;
							break;
						}
					}
				}
				if (skip) continue;
				let z = 0;
				for (let l = levels - 1; l >= 0; l--) {
					z = msb[l + 1]![at(l + 1, x, y)]!;
					const i = at(l, x, y);
					if (!msbSet[l]![i]) {
						while (!hb.bit()) z++;
						msb[l]![i] = z;
						msbSet[l]![i] = 1;
					}
				}
				if (z > band.kmax) fail('bad HTJ2K packet');
				let passes = 1;
				if (hb.bit()) {
					passes = 2;
					if (hb.bit()) {
						const a = hb.bits(2);
						passes = 3 + a;
						if (a === 3) {
							const c = hb.bits(5);
							passes = 6 + c;
							if (c === 31) passes = 37 + hb.bits(7);
						}
					}
				}
				const placeholders = Math.floor((passes - 1) / 3);
				passes -= placeholders * 3;
				let lblock = 3;
				while (hb.bit()) lblock++;
				const len0 = hb.bits(lblock + 31 - Math.clz32(placeholders * 3 + 1));
				if (len0 < 2 || len0 >= 65535) fail('bad HTJ2K packet');
				const len1 = passes > 1 ? hb.bits(lblock + (passes > 2 ? 1 : 0)) : 0;
				if (passes > 1 && len1) fail('HTJ2K refinement passes are not supported (OpenEXR does not write them)');
				blocks[bi]!.push([y * nw + x, z + placeholders, len0]);
			}
		}
	}
	if (!seen) hb.bit();
	hb.end_();
}

const u16 = (d: Uint8Array, p: number): number => (d[p]! << 8) | d[p + 1]!;
const u32 = (d: Uint8Array, p: number): number => u16(d, p) * 65536 + u16(d, p + 2);

/** Decodes a codestream into each component's samples, as OpenEXR then stores them (16 or 32 bits, raw). */
function decodeCodestream(d: Uint8Array, fits: (w: number, h: number) => boolean): { width: number; height: number; levels: number; reversible: boolean; comps: Array<{ w: number; h: number; xr: number; yr: number; reversible: boolean; data: Float64Array }> } {
	if (u16(d, 0) !== 0xff4f || u16(d, 2) !== 0xff51) fail('bad HTJ2K codestream');
	// SIZ
	const lsiz = u16(d, 4);
	const width = u32(d, 8), height = u32(d, 12), x0 = u32(d, 16), y0 = u32(d, 20);
	const tw = u32(d, 24), th = u32(d, 28);
	const n = u16(d, 40);
	if (lsiz !== 38 + 3 * n || !n) fail('bad HTJ2K codestream');
	if (x0 || y0 || u32(d, 32) || u32(d, 36) || tw < width || th < height) fail('HTJ2K codestreams with more than one tile or an offset are not supported');
	if (!fits(width, height)) fail('HTJ2K chunk does not match its block');
	const comps: Component[] = [];
	for (let c = 0; c < n; c++) {
		const ssiz = d[42 + c * 3]!;
		comps.push({ depth: (ssiz & 0x7f) + 1, signed: !!(ssiz & 0x80), xr: d[43 + c * 3]!, yr: d[44 + c * 3]!, levels: 0, cbw: 0, cbh: 0, reversible: true, precincts: undefined, quant: undefined, nlt: undefined });
		if (!comps[c]!.xr || !comps[c]!.yr || comps[c]!.depth > 38) fail('bad HTJ2K codestream');
	}
	let p = 2 + 2 + lsiz;
	let mainLevels = 0, mainReversible = true;
	let order = 0, layers = 1, colour = false, sop = false, eph = false, haveCod = false;
	const coc = new Set<number>(), qcc = new Set<number>(), nltc = new Set<number>();
	let allNlt: NLT | undefined;
	const cidx = (q: number): [number, number] => (n < 257 ? [d[q]!, q + 1] : [u16(d, q), q + 2]);
	const readCod = (q: number, c: Component, scod: number): void => {
		c.levels = d[q]!;
		c.cbw = d[q + 1]! + 2;
		c.cbh = d[q + 2]! + 2;
		const style = d[q + 3]!;
		if (c.levels > 32 || c.cbw > 10 || c.cbh > 10 || c.cbw + c.cbh > 12) fail('bad HTJ2K codestream');
		if ((style & 0x40) !== 0x40 || style & 0xb7) fail(`HTJ2K code-block style ${style} is not supported`);
		c.reversible = d[q + 4] === 1;
		if (d[q + 4]! > 1) fail('HTJ2K custom wavelets are not supported');
		c.precincts = scod & 1 ? Array.from({ length: c.levels + 1 }, (_, i) => d[q + 5 + i]!) : undefined;
	};
	const readQcd = (q: number, end: number, c: Component): void => {
		const sq = d[q]!, style = sq & 31;
		if (style !== 0 && style !== 2) fail('HTJ2K derived quantization is not supported');
		const steps: number[] = [];
		for (let i = q + 1; i < end; i += style ? 2 : 1) steps.push(style ? u16(d, i) : d[i]!);
		if (!steps.length) fail('bad HTJ2K codestream');
		c.quant = { guard: sq >> 5, style, steps };
	};
	for (;;) {
		if (p + 4 > d.length) fail('HTJ2K codestream ends early');
		const m = u16(d, p), len = u16(d, p + 2), q = p + 4, end = p + 2 + len;
		if (m === 0xff90) break;
		if (end > d.length || len < 2) fail('HTJ2K codestream ends early');
		if (m === 0xff52) {
			const scod = d[q]!;
			order = d[q + 1]!;
			layers = u16(d, q + 2);
			colour = d[q + 4] === 1;
			sop = !!(scod & 2);
			eph = !!(scod & 4);
			for (const c of comps) if (!coc.has(comps.indexOf(c))) readCod(q + 5, c, scod);
			mainLevels = d[q + 5]!;
			mainReversible = d[q + 9] === 1;
			haveCod = true;
		} else if (m === 0xff53) {
			const [i, r] = cidx(q);
			const c = comps[i] ?? fail('bad HTJ2K codestream');
			readCod(r + 1, c, d[r]!);
			coc.add(i);
		} else if (m === 0xff5c) {
			for (const [i, c] of comps.entries()) if (!qcc.has(i)) readQcd(q, end, c);
		} else if (m === 0xff5d) {
			const [i, r] = cidx(q);
			readQcd(r, end, comps[i] ?? fail('bad HTJ2K codestream'));
			qcc.add(i);
		} else if (m === 0xff76) {
			const i = u16(d, q), bd = d[q + 2]!, type = d[q + 3]!;
			if (type !== 0 && type !== 3 && type !== 4 && type !== 2) fail(`HTJ2K non-linearity ${type} is not supported`);
			let lut: NLT['lut'];
			if (type === 2 || type === 4) {
				const num = u16(d, q + 4) + 1, dmin = u32(d, q + 6), dmax = u32(d, q + 10), ptv = d[q + 14]!;
				const bytes = ptv <= 8 ? 1 : ptv <= 16 ? 2 : 4;
				if (dmin >= dmax || !ptv || ptv > 32 || q + 15 + num * bytes > end) fail('bad HTJ2K codestream');
				const div = 2 ** -((bd & 0x7f) + 1);
				const points = new Float32Array(num + 1);
				for (let k = 0; k < num; k++) points[k] = f32((bytes === 1 ? d[q + 15 + k]! : bytes === 2 ? u16(d, q + 15 + k * 2) : u32(d, q + 15 + k * 4)) * div);
				points[num] = points[num - 1]!;
				const s = 1 / (2 ** 32 - 1);
				const min = f32(dmin * s), max = f32(dmax * s);
				lut = { min, max, delta: f32(f32(max - min) / (num - 1)), inv: f32((num - 1) / f32(max - min)), points };
			}
			const rec: NLT = { depth: (bd & 0x7f) + 1, signed: !!(bd & 0x80), type, ...(lut ? { lut } : {}) };
			if (i === 0xffff) allNlt = rec;
			else if (comps[i]) {
				comps[i].nlt = rec;
				nltc.add(i);
			} else fail('bad HTJ2K codestream');
		} else if (m === 0xff5e || m === 0xff5f || m === 0xff60 || m === 0xff63) fail(`HTJ2K marker ${m.toString(16)} is not supported`);
		p = end;
	}
	if (!haveCod || comps.some((c) => !c.quant)) fail('bad HTJ2K codestream');
	if (layers !== 1) fail('HTJ2K codestreams with more than one quality layer are not supported');
	comps.forEach((c, i) => {
		if (!nltc.has(i) && allNlt) c.nlt = allNlt;
	});
	// Tile parts: their packets, in order, are one stream.
	const parts: Uint8Array[] = [];
	while (p + 2 <= d.length && u16(d, p) === 0xff90) {
		if (u16(d, p + 2) !== 10 || u16(d, p + 4) !== 0) fail('bad HTJ2K tile part');
		const psot = u32(d, p + 6);
		let q = p + 12;
		const end = psot ? p + psot : d.length - 2;
		if (end > d.length) fail('HTJ2K codestream ends early');
		while (u16(d, q) !== 0xff93) {
			const mk = u16(d, q);
			if (mk !== 0xff64 && mk !== 0xff58) fail(`HTJ2K tile-part marker ${mk.toString(16)} is not supported`);
			q += 2 + u16(d, q + 2);
			if (q + 2 > end) fail('bad HTJ2K tile part');
		}
		parts.push(d.subarray(q + 2, end));
		p = end;
	}
	const stream = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
	parts.reduce((o, x) => (stream.set(x, o), o + x.length), 0);

	// Each component's resolutions and subbands.
	const gain = [1, 2, 2, 4];
	const geo = comps.map((c) => {
		const W = Math.ceil(width / c.xr), H = Math.ceil(height / c.yr);
		const res: Array<{ w: number; h: number; bands: Band[]; cbw: number; cbh: number }> = [];
		const q = c.quant!;
		for (let r = 0; r <= c.levels; r++) {
			const w = Math.ceil(W / 2 ** (c.levels - r)), h = Math.ceil(H / 2 ** (c.levels - r));
			const pp = c.precincts?.[r] ?? 0xff;
			const ppx = c.precincts ? pp & 15 : 15, ppy = c.precincts ? pp >> 4 : 15;
			if (w > 2 ** ppx || h > 2 ** ppy) fail('HTJ2K codestreams with more than one precinct a resolution are not supported');
			const cbw = 2 ** Math.min(c.cbw, ppx - (r ? 1 : 0)), cbh = 2 ** Math.min(c.cbh, ppy - (r ? 1 : 0));
			const sizes = r ? [[w >> 1, (h + 1) >> 1], [(w + 1) >> 1, h >> 1], [w >> 1, h >> 1]] : [[w, h]];
			const bands = sizes.map(([bw, bh], i): Band => {
				const kind = r ? i + 1 : 0;
				const idx = Math.min(r ? (r - 1) * 3 + kind : 0, q.steps.length - 1);
				const step = q.steps[idx]!;
				const kmax = (q.style ? (step >> 11) - 1 : Math.max((step >> 3) - 1, 0)) + q.guard;
				let delta = 0;
				if (!c.reversible) {
					if (q.style !== 2) fail('bad HTJ2K quantization');
					delta = f32(f32(f32(((step & 0x7ff) | 0x800) * gain[kind]!) / 2048) / 2 ** (step >> 11)) / 2 ** (31 - kmax);
				}
				return { w: bw!, h: bh!, kind, kmax, delta, data: new Float64Array(bw! * bh!) };
			});
			res.push({ w, h, bands, cbw, cbh });
		}
		return { W, H, res };
	});

	// Packets, in progression order (one layer and one precinct each, so only resolution and component matter).
	const hb = new HeaderBits(stream, 0, stream.length);
	const max = Math.max(...comps.map((c) => c.levels));
	const visits: Array<[number, number]> = [];
	if (order <= 2) for (let r = 0; r <= max; r++) comps.forEach((c, i) => r <= c.levels && visits.push([i, r]));
	else if (order <= 4) comps.forEach((c, i) => { for (let r = 0; r <= c.levels; r++) visits.push([i, r]); });
	else fail('bad HTJ2K progression order');
	const out = new Float64Array(64 * 64 * 2);
	let block = out;
	for (const [ci, r] of visits) {
		if (hb.pos >= stream.length) break;
		const R = geo[ci]!.res[r]!;
		if (sop && u16(stream, hb.pos) === 0xff91) hb.pos += 6;
		const blocks = R.bands.map((): Array<[number, number, number]> => []);
		readPacket(hb, R.bands, R.cbw, R.cbh, blocks);
		if (eph) {
			if (u16(stream, hb.pos) !== 0xff92) fail('bad HTJ2K packet');
			hb.pos += 2;
		}
		R.bands.forEach((band, bi) => {
			const nw = Math.ceil(band.w / R.cbw);
			for (const [k, z, len] of blocks[bi]!) {
				if (hb.pos + len > stream.length) fail('HTJ2K data ends early');
				const bx = (k % nw) * R.cbw, by = Math.floor(k / nw) * R.cbh;
				const w = Math.min(R.cbw, band.w - bx), h = Math.min(R.cbh, band.h - by);
				if (block.length < w * h) block = new Float64Array(w * h);
				block.fill(0, 0, w * h);
				decodeBlock(stream, hb.pos, len, z, w, h, block);
				hb.pos += len;
				// Reversible: ⌊(v + 2) · 2^(Kmax − Zblk − 2)⌋; irreversible: (v + 2) · 2^(29 − Zblk) · Δ, in float32.
				const sr = 2 ** (band.kmax - z - 2), si = 2 ** (29 - z);
				const comp = comps[ci]!;
				for (let j = 0; j < h; j++) {
					for (let i = 0; i < w; i++) {
						const v = block[j * w + i]!;
						if (!v) continue;
						const m = Math.abs(v);
						const a = comp.reversible ? Math.floor(m * sr) : f32(f32(m * si) * band.delta);
						band.data[(by + j) * band.w + bx + i] = v < 0 ? -a : a;
					}
				}
			}
		});
	}

	// Inverse wavelet transforms.
	const planes = comps.map((c, ci) => {
		const g = geo[ci]!;
		let plane = g.res[0]!.bands[0]!.data;
		for (let r = 1; r <= c.levels; r++) {
			const R = g.res[r]!, w = R.w, h = R.h;
			const lw = (w + 1) >> 1;
			const next = new Float64Array(w * h);
			const [hl, lh_, hh] = R.bands;
			for (let y = 0; y < h; y++) {
				const ly = y >> 1;
				for (let x = 0; x < w; x++) {
					const lx = x >> 1;
					next[y * w + x] = y & 1 ? (x & 1 ? hh!.data[ly * hh!.w + lx]! : lh_!.data[ly * lh_!.w + lx]!) : x & 1 ? hl!.data[ly * hl!.w + lx]! : plane[ly * lw + lx]!;
				}
			}
			for (let y = 0; y < h; y++) synth(next, y * w, 1, w, c.reversible);
			for (let x = 0; x < w; x++) synth(next, x, w, h, c.reversible);
			plane = next;
		}
		return plane;
	});

	// Colour transform, then each component's conversion to integers.
	if (colour && n >= 3) {
		const [a, b, c] = planes as [Float64Array, Float64Array, Float64Array];
		if (a.length !== b.length || a.length !== c.length || comps[0]!.reversible !== comps[1]!.reversible || comps[0]!.reversible !== comps[2]!.reversible) fail('bad HTJ2K colour transform');
		const k = comps[0]!.reversible ? undefined : ict();
		for (let i = 0; i < a.length; i++) {
			const yv = a[i]!, cb = b[i]!, cr = c[i]!;
			if (!k) {
				const g = yv - Math.floor((cb + cr) / 4);
				a[i] = cr + g;
				b[i] = g;
				c[i] = cb + g;
			} else {
				b[i] = f32(f32(yv - f32(k[0] * cr)) - f32(k[1] * cb));
				a[i] = f32(yv + f32(k[2] * cr));
				c[i] = f32(yv + f32(k[3] * cb));
			}
		}
	}
	return {
		width,
		height,
		levels: mainLevels,
		reversible: mainReversible,
		comps: comps.map((c, i) => ({ w: geo[i]!.W, h: geo[i]!.H, xr: c.xr, yr: c.yr, reversible: c.reversible, data: toIntegers(planes[i]!, c) })),
	};
}

let ictK: [number, number, number, number] | undefined;
/** ICT inverse factors (Cr to G, Cb to G, Cr to R, Cb to B), from OpenJPH's float constants. */
function ict(): [number, number, number, number] {
	const r = f32(0.299), g = f32(0.587), b = f32(0.114);
	return (ictK ??= [f32((2 * r * (1 - r)) / g), f32((2 * b * (1 - b)) / g), f32(2 * (1 - r)), f32(2 * (1 - b))]);
}

const K97 = f32(1.230174104914001);
const A97 = [0.443506852043971, 0.882911075530934, -0.052980118572961, -1.586134342059924].map(f32);

/** One-dimensional wavelet synthesis in place, over `n` samples `stride` apart from `at` (even ones low-pass). */
function synth(x: Float64Array, at: number, stride: number, n: number, reversible: boolean): void {
	if (n < 2) return;
	const g = (i: number): number => x[at + (i < 0 ? -i : i >= n ? 2 * n - 2 - i : i) * stride]!;
	if (reversible) {
		for (let i = 0; i < n; i += 2) x[at + i * stride] = x[at + i * stride]! - Math.floor((g(i - 1) + g(i + 1) + 2) / 4);
		for (let i = 1; i < n; i += 2) x[at + i * stride] = x[at + i * stride]! + Math.floor((g(i - 1) + g(i + 1)) / 2);
		return;
	}
	const kinv = f32(1 / K97);
	for (let i = 0; i < n; i++) x[at + i * stride] = f32(x[at + i * stride]! * (i & 1 ? kinv : K97));
	for (let s = 0; s < 4; s++) {
		const a = A97[s]!;
		for (let i = s & 1; i < n; i += 2) x[at + i * stride] = f32(x[at + i * stride]! - f32(a * f32(g(i - 1) + g(i + 1))));
	}
}

/** OpenJPH's float to int rounding: half away from zero, in float32. */
const round = (v: number): number => Math.trunc(f32(v + (v >= 0 ? 0.5 : -0.5)));

/** A component's samples as the integers OpenEXR stores: DC level shift, binary complement or LUT non-linearity. */
function toIntegers(p: Float64Array, c: Component): Float64Array {
	const nb = c.depth, nlt = c.nlt;
	const out = new Float64Array(p.length);
	if (c.reversible) {
		const shift = 2 ** (nb - 1);
		if (nlt && nlt.type !== 0 && (nlt.type !== 3 || !c.signed)) fail(`HTJ2K non-linearity ${nlt.type} on a reversible component is not supported`);
		for (let i = 0; i < p.length; i++) {
			const v = p[i]!;
			out[i] = nlt?.type === 3 ? (v >= 0 ? v : -v - shift - 1) : c.signed ? v : v + shift;
		}
		return out;
	}
	const lut = nlt?.lut;
	if (lut) {
		const mul = f32(2 ** nlt.depth), half = f32(2 ** (nlt.depth - 1)), bias = 2 ** (nlt.depth - 1) + 1;
		const pts = lut.points;
		for (let i = 0; i < p.length; i++) {
			let t = f32(p[i]! + 0.5);
			t = Math.min(Math.max(t, lut.min), lut.max);
			const k = Math.floor(f32(f32(t - lut.min) * lut.inv));
			const dk = f32(lut.min + f32(k * lut.delta));
			const tk = pts[k]!, tk1 = pts[k + 1] ?? tk;
			const z = f32(tk + f32(f32(f32(t - dk) * lut.inv) * f32(tk1 - tk)));
			let v: number;
			if (nlt.signed) {
				v = round(f32(f32(z * mul) - half));
				if (nlt.type === 4 && v < 0) v = (-v - bias) | 0;
			} else v = round(f32(z * mul));
			out[i] = v;
		}
		return out;
	}
	const mul = f32(2 ** nb), lim = 2 ** (nb - 1);
	for (let i = 0; i < p.length; i++) {
		const t = f32(p[i]! * mul);
		let v = t >= -lim ? (t < lim ? round(t) : lim - 1) : -lim;
		if (c.signed) {
			if (nlt?.type === 3 && v < 0) v = -v - lim - 1;
		} else v += lim;
		out[i] = v;
	}
	return out;
}

// ---- OpenEXR's chunks ----

/** HTJ2K header magic numbers: "HT" (HTJ2K, and LJ2K from OpenEXR 3.5.0 and 3.5.1), "HL" (LJ2K since). */
const HT = 0x4854, HL = 0x484c;

/** Rounds to the nearest half, ties to even, as bits. */
function halfBits(v: number): number {
	const f = new Float32Array([v]), u = new Uint32Array(f.buffer)[0]!;
	const sign = (u >>> 16) & 0x8000, e = (u >>> 23) & 255, m = u & 0x7fffff;
	if (e === 255) return sign | 0x7c00 | (m ? 0x200 : 0);
	const he = e - 112;
	if (he >= 31) return sign | 0x7c00;
	if (he <= 0) {
		if (he < -10) return sign;
		const mm = m | 0x800000, sh = 14 - he;
		let r = mm >> sh;
		const rem = mm & ((1 << sh) - 1), halfway = 1 << (sh - 1);
		if (rem > halfway || (rem === halfway && r & 1)) r++;
		return sign | r;
	}
	let r = (he << 10) | (m >> 13);
	const rem = m & 0x1fff;
	if (rem > 0x1000 || (rem === 0x1000 && r & 1)) r++;
	return sign | r;
}

/** OpenEXR 3.5.0 and 3.5.1 LJ2K files store lossy samples in a log-like domain; this undoes it. */
function legacy(v: number, bits16: boolean): number {
	const tf = (x: number): number => {
		const s = x < 0 ? -1 : 1, a = Math.abs(x), k = f32(2.2);
		return s * (a <= 1 ? a ** k : Math.exp(k * (a - 1)));
	};
	if (bits16) return halfBits(tf(Math.min(Math.max(v, -32767), 32767) / 5424.23808866629));
	const x = tf(v / 51961246.180338), m = 3.4028234663852886e38;
	return new Uint32Array(new Float32Array([Math.min(Math.max(x, -m), m)]).buffer)[0]!;
}

/**
 * Undoes OpenEXR's HTJ2K compression of a chunk (its internal_ht.cpp): a big-endian header (magic, payload size,
 * then each codestream component's channel index), then the codestream. LJ2K pads lossy chunks to sizes the
 * wavelet folds cleanly, which this crops.
 */
function unht(src: Uint8Array, channels: readonly EXRChannel[], b: EXRBlock, deep: unknown, lj2k: boolean): Uint8Array {
	if (deep !== undefined) fail('HTJ2K deep images are not supported');
	if (src.length < 8) fail('bad HTJ2K chunk');
	const magic = u16(src, 0), plen = u32(src, 2), count = u16(src, 6);
	if ((magic !== HT && !(lj2k && magic === HL)) || 6 + plen > src.length || count !== channels.length || 8 + 2 * count > 6 + plen) fail('bad HTJ2K chunk header');
	const map: number[] = [];
	for (let i = 0; i < count; i++) {
		const f = u16(src, 8 + 2 * i);
		if (f >= count || map.includes(f)) fail('bad HTJ2K chunk header');
		map.push(f);
	}
	const cw = b.x1 - b.x0 + 1, ch = b.y1 - b.y0 + 1;
	// Lossy chunks are padded, by repeating their last row and column, to the next size of 1 + a multiple of 2^levels
	// (at most 5 levels, so by at most 31).
	const cs = decodeCodestream(src.subarray(6 + plen), (w, h) => w >= cw && h >= ch && w - cw < 32 && h - ch < 32);
	if (cs.comps.length !== count) fail('HTJ2K chunk does not match its block');
	const out = new Uint8Array(b.size);
	const dv = new DataView(out.buffer);
	const pad = (n: number): number => n + ((((1 - n) % 2 ** cs.levels) + 2 ** cs.levels) % 2 ** cs.levels);
	const padded = cs.width !== cw || cs.height !== ch;
	if (padded && (cs.reversible || cs.levels > 5 || cs.width !== pad(cw) || cs.height !== pad(ch))) fail('HTJ2K chunk does not match its block');
	cs.comps.forEach((comp, ci) => {
		const f = map[ci]!, c = channels[f]!, nx = b.nx[f]!, rows = b.rows[f]!;
		if (padded ?  comp.xr !== 1 || comp.yr !== 1 || c.xs !== 1 || c.ys !== 1 || comp.w < nx || comp.h < rows.length : comp.w !== nx || comp.h !== rows.length) fail('HTJ2K chunk does not match its block');
		const old = lj2k && magic === HT && !comp.reversible;
		rows.forEach((at, y) => {
			for (let x = 0; x < nx; x++) {
				let v = comp.data[y * comp.w + x]!;
				if (old) v = legacy(v, c.bytes === 2);
				if (c.bytes === 2) dv.setUint16(at + x * 2, v & 0xffff, true);
				else dv.setUint32(at + x * 4, v >>> 0, true);
			}
		});
	});
	return out;
}

/**
 * Lets `decodeEXR()` read OpenEXR 3.5's HTJ2K256, HTJ2K32 and LJ2K compressions (High-Throughput JPEG 2000). Call
 * it once; apps that never do leave the decoder out of their bundle.
 */
export function useEXRHTJ2K(): void {
	registerEXRCodec(10, (s, c, b, d) => unht(s, c, b, d, false));
	registerEXRCodec(11, (s, c, b, d) => unht(s, c, b, d, false));
	registerEXRCodec(12, (s, c, b, d) => unht(s, c, b, d, true));
}
