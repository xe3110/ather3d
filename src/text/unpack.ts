// Web fonts back into the `.ttf` or `.otf` they were made from, as far as parseFont() needs them.

export interface UnpackOptions {
	/** Takes Brotli apart, for `.woff2` (default: the runtime's own `DecompressionStream`, or a decoder loaded on demand where that can't). */
	readonly brotli?: (data: Uint8Array<ArrayBuffer>) => Uint8Array | Promise<Uint8Array>;
}

const TAGS = 'cmapheadhheahmtxmaxpnameOS/2postcvt fpgmglyflocaprepCFF VORGEBDTEBLCgasphdmxkernLTSHPCLTVDMXvheavmtxBASEGDEFGPOSGSUBEBSCJSTFMATHCBDTCBLCCOLRCPALSVG sbixacntavarbdatblocbslncvarfdscfeatfmtxfvargvarhstyjustlcarmortmorxopbdproptrakZapfSilfGlatGlocFeatSill';

const inflate = async (data: Uint8Array<ArrayBuffer>, format: string): Promise<Uint8Array<ArrayBuffer>> =>
	new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream(format as CompressionFormat))).arrayBuffer());

const unpackBrotli = async (data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> => {
	try {
		new DecompressionStream('brotli' as CompressionFormat);
	} catch {
		const { unbrotli } = await import('./brotli.ts');
		return unbrotli(data) ?? unbrotli(data, await (await import('./brotli-words.ts')).loadWords())!;
	}
	return inflate(data, 'brotli');
};

/** Reads bytes from the front of `data`. */
const reader = (data: Uint8Array) => {
	let o = 0;
	const u8 = (): number => data[o++]!, u16 = (): number => (u8() << 8) | u8();
	return {
		u8,
		u16,
		u32: (): number => u16() * 65536 + u16(),
		take: (n: number): Uint8Array => data.subarray(o, (o += n)),
		/** Numbers in as few bytes as they need: seven bits a byte, or one to three bytes. */
		base128() {
			let n = 0, b;
			do n = n * 128 + ((b = u8()) & 127);
			while (b & 128);
			return n;
		},
		short() {
			const b = u8();
			return b === 253 ? u16() : b === 254 ? u8() + 506 : b === 255 ? u8() + 253 : b;
		},
	};
};

/** `.woff2` keeps glyphs in seven streams, by what is alike. Puts them together again, without their boxes and hints. */
const rebuildGlyphs = (data: Uint8Array): { glyf: Uint8Array; loca: Uint8Array } => {
	const head = reader(data);
	head.u32();
	const count = head.u16();
	head.u16();
	const sizes = Array.from({ length: 7 }, () => head.u32()), [contours, points, flags, glyph, composite] = sizes.map((n) => reader(head.take(n))) as [ReturnType<typeof reader>, ReturnType<typeof reader>, ReturnType<typeof reader>, ReturnType<typeof reader>, ReturnType<typeof reader>];
	const out: number[] = [], loca = new DataView(new ArrayBuffer((count + 1) * 4)), put = (...all: number[]): void => { for (const v of all) out.push((v >> 8) & 255, v & 255); };
	for (let g = 0; g < count; g++) {
		loca.setUint32(g * 4, out.length);
		const n = contours.u16();
		if (n === 0xffff) {
			put(n, 0, 0, 0, 0);
			for (let more = 32, hints = 0; more || hints; ) {
				if (!more) {
					// Instructions follow the parts: how many is said here, and that there are none is said there.
					glyph.short();
					break;
				}
				const f = composite.u16();
				hints |= f & 256;
				more = f & 32;
				put(f & ~256);
				out.push(...composite.take(2 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0)));
			}
		} else if (n) {
			put(n, 0, 0, 0, 0);
			let end = -1;
			for (let c = 0; c < n; c++) put((end += points.short()));
			put(0);
			const on: number[] = [], xs: number[] = [], ys: number[] = [];
			for (let i = 0; i <= end; i++) {
				const flag = flags.u8(), f = flag & 127, b = glyph.u8(), sign = (k: number): number => (k & 1 ? 1 : -1);
				let dx = 0, dy = 0;
				if (f < 10) dy = ((f & 14) << 7) + b;
				else if (f < 20) dx = (((f - 10) & 14) << 7) + b;
				else if (f < 84) (dx = 1 + ((f - 20) & 48) + (b >> 4)), (dy = 1 + (((f - 20) & 12) << 2) + (b & 15));
				else if (f < 120) (dx = 1 + (Math.floor((f - 84) / 12) << 8) + b), (dy = 1 + ((((f - 84) % 12) >> 2) << 8) + glyph.u8());
				else if (f < 124) { const c = glyph.u8(); (dx = (b << 4) + (c >> 4)), (dy = ((c & 15) << 8) + glyph.u8()); }
				else (dx = (b << 8) + glyph.u8()), (dy = glyph.u16());
				on.push(+!(flag >> 7)), xs.push(dx * sign(f)), ys.push(dy * sign(f < 10 ? f : f >> 1));
			}
			glyph.short();
			out.push(...on), put(...xs, ...ys);
		}
		while (out.length & 3) out.push(0);
	}
	loca.setUint32(count * 4, out.length);
	return { glyf: Uint8Array.from(out), loca: new Uint8Array(loca.buffer) };
};

/** A `.woff` or `.woff2` file as `parseFont()` takes it. Any other comes back as it is. */
export async function unpackFont(file: ArrayBuffer | Uint8Array, { brotli = unpackBrotli }: UnpackOptions = {}): Promise<Uint8Array> {
	const data = new Uint8Array(file as ArrayBuffer), head = reader(data), kind = head.u32(), tables = new Map<string, Uint8Array>();
	if (kind !== 0x774f4646 && kind !== 0x774f4632) return data;
	const flavor = head.u32(), tag = (): string => String.fromCharCode(...head.take(4));
	head.u32();
	const count = head.u16();
	if (kind === 0x774f4646) {
		head.take(30);
		for (let i = 0; i < count; i++) {
			const name = tag(), at = head.u32(), size = head.u32(), whole = head.u32(), part = data.subarray(at, at + size);
			head.u32();
			tables.set(name, size < whole ? await inflate(part, 'deflate') : part);
		}
	} else {
		if (flavor === 0x74746366) throw new Error('ather3d: unpackFont() takes one font, not a collection');
		head.take(6);
		const packed = head.u32();
		head.take(24);
		const list = Array.from({ length: count }, () => {
			const f = head.u8(), name = (f & 63) === 63 ? tag() : TAGS.substr((f & 63) * 4, 4), whole = head.base128(), changed = name === 'glyf' || name === 'loca' ? f < 64 : f > 63;
			return [name, changed ? head.base128() : whole, changed] as const;
		});
		const body = reader(await brotli(head.take(packed).slice()));
		for (const [name, size, changed] of list) {
			const part = body.take(size);
			if (!changed) tables.set(name, part.slice());
			else if (name === 'glyf') {
				const { glyf, loca } = rebuildGlyphs(part);
				tables.set('glyf', glyf).set('loca', loca);
			} else if (name === 'hmtx') tables.set(name, part);
		}
		// Letters' widths without their left edges: put back as zeros, as nothing here reads them.
		const widths = tables.get('hmtx')!, wide = reader(tables.get('hhea')!.subarray(34)).u16();
		if (list.some(([name, , changed]) => changed && name === 'hmtx')) tables.set('hmtx', Uint8Array.from({ length: wide * 4 }, (_, i) => (i & 2 ? 0 : widths[1 + (i >> 2) * 2 + (i & 1)]!)));
		if (list.some(([name, , changed]) => changed && name === 'glyf')) tables.get('head')!.set([0, 1], 50);
	}
	let at = 12 + count * 16;
	const out = new Uint8Array([...tables.values()].reduce((sum, t) => sum + ((t.length + 3) & ~3), at)), view = new DataView(out.buffer);
	view.setUint32(0, flavor);
	view.setUint16(4, count);
	[...tables].forEach(([name, t], i) => {
		[...name].forEach((c, k) => (out[12 + i * 16 + k] = c.charCodeAt(0)));
		view.setUint32(20 + i * 16, at);
		view.setUint32(24 + i * 16, t.length);
		out.set(t, at);
		at += (t.length + 3) & ~3;
	});
	return out;
}
