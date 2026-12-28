// The moving pictures of AVIF files (image sequences): where their frames are, when each is shown, and playing them with
// ./av1.ts. ./avif.ts and createAnimatedAVIF() load this file on demand.
import type { TextureData } from '../core/index.ts';
import type { createAV1, AV1Decoder, AV1Picture } from './av1.ts';
import type { PaintAVIF } from './avif.ts';
import { boxReader, fail, find, type Box } from './avif-boxes.ts';

interface Track {
	/** Where each frame's bytes are. */
	readonly samples: [number, number][];
	/** The frames that need no other one, in order. */
	readonly keys: number[];
	/** Color and shape, like a still picture's properties. */
	readonly props: Box[];
}
export interface AVIFTracks {
	readonly color: Track;
	readonly alpha: Track | undefined;
	readonly premultiplied: boolean;
	/** When each frame starts, and when the last one ends, in seconds. */
	readonly times: number[];
	/** How often the file says it is played. */
	readonly plays: number;
}

/** Finds the moving picture of the AVIF file `b`, if it has one. */
export function readTracks(b: Uint8Array): AVIFTracks | undefined {
	const { u, text, boxes } = boxReader(b);
	const inside = (box: Box | undefined, from = 0): Box[] => (box ? boxes(box[1] + from, box[2]) : []);
	const moov = inside(find(boxes(0, b.length), 'moov')), time = find(moov, 'mvhd');
	if (!time) return;
	/** Times are 8 bytes long in version 1 of these boxes, which moves what follows. */
	const at = (box: Box, short: number, long: number, n = 4): number => (b[box[1]] ? u(box[1] + long, n === 4 ? 4 : 8) : u(box[1] + short, 4));
	const tracks = moov.flatMap((box) => {
		const trak = box[0] === 'trak' ? inside(box) : [], head = find(trak, 'tkhd'), mdia = inside(find(trak, 'mdia')), clock = find(mdia, 'mdhd'), stbl = inside(find(inside(find(mdia, 'minf')), 'stbl'));
		const entry = inside(find(stbl, 'stsd'), 8)[0], [stsz, stsc, stts, stss] = ['stsz', 'stsc', 'stts', 'stss'].map((k) => find(stbl, k)), places = find(stbl, 'stco') ?? find(stbl, 'co64');
		if (!head || !clock || entry?.[0] !== 'av01' || !stsz || !stsc || !stts || !places) return [];
		const count = u(stsz[1] + 8, 4), same = u(stsz[1] + 4, 4), wide = places[0] === 'co64' ? 8 : 4;
		if (!count || count > b.length) fail();
		// Frames lie one after the other in chunks. A list says from which chunk on there are how many in each.
		const samples: [number, number][] = [];
		for (let i = 0, run = 0, per = 0; samples.length < count; i++) {
			if (i >= u(places[1] + 4, 4)) fail();
			while (run < u(stsc[1] + 4, 4) && u(stsc[1] + 8 + run * 12, 4) <= i + 1) per = u(stsc[1] + 12 + run++ * 12, 4);
			let p = u(places[1] + 8 + i * wide, wide);
			for (let k = 0; k < per && samples.length < count; k++) {
				const size = same || u(stsz[1] + 12 + samples.length * 4, 4);
				samples.push([p, (p += size)]);
				if (p > b.length) fail('the AVIF image is cut short');
			}
		}
		const times = [0], scale = at(clock, 12, 20) || 1;
		for (let i = 0; i < u(stts[1] + 4, 4) && times.length <= count; i++) for (let k = u(stts[1] + 8 + i * 8, 4); k > 0 && times.length <= count; k--) times.push(times[times.length - 1]! + u(stts[1] + 12 + i * 8, 4));
		while (times.length <= count) times.push(times[times.length - 1]!);
		const keys = stss ? Array.from({ length: Math.min(count, u(stss[1] + 4, 4)) }, (_, i) => u(stss[1] + 8 + i * 4, 4) - 1) : samples.map((_, i) => i);
		// Played again while the track lasts longer than the part it repeats.
		const edit = find(inside(find(trak, 'edts')), 'elst'), length = edit && at(edit, 8, 8, 8), total = at(head, 20, 28, 8);
		const plays = !edit ? Infinity : !(b[edit[1] + 3]! & 1) ? 1 : total >= 2 ** 32 - 1 || !length ? Infinity : Math.max(1, Math.ceil(total / length));
		const refs = (kind: string): number[] => {
			const r = find(inside(find(trak, 'tref')), kind);
			return r ? Array.from({ length: (r[2] - r[1]) >> 2 }, (_, i) => u(r[1] + i * 4, 4)) : [];
		};
		const props = boxes(entry[1] + 78, entry[2]), aux = find(props, 'auxi');
		return [{ samples, keys, props, times: times.map((t) => t / scale), plays, id: at(head, 12, 20), alphaOf: refs('auxl'), prem: refs('prem'), isAlpha: !!aux && /alpha|auxid:1/.test(text(aux[1] + 4, aux[2] - aux[1] - 4)) }];
	});
	const color = tracks.find((t) => !t.alphaOf.length), alpha = color && tracks.find((t) => t.isAlpha && t.alphaOf.includes(color.id) && t.samples.length === color.samples.length);
	return color && { color, alpha, premultiplied: !!alpha && color.prem.includes(alpha.id), times: color.times, plays: color.plays };
}

/** Returns what decodes the picture's frame `i`. The next one is quickest: others start from the last frame that needs no other. */
export function playTracks(b: Uint8Array, { color, alpha, premultiplied }: AVIFTracks, decoder: typeof createAV1, paint: PaintAVIF): (i: number) => Promise<TextureData> {
	const reader = ({ samples, keys, props }: Track): ((i: number) => Promise<AV1Picture>) => {
		const layers = find(props, 'a1op'), config = find(props, 'av1C');
		let decode: AV1Decoder | undefined, done = -1, last: AV1Picture | undefined;
		return async (i) => {
			let key = 0;
			for (const k of keys) if (k <= i && k > key) key = k;
			let from = done <= i && done >= key ? done + 1 : key;
			if (!decode) {
				decode = decoder(layers && b[layers[1]]);
				if (config) await decode(b.subarray(config[1] + 4, config[2]));
			}
			// Until a frame is whole, the next call starts from a key frame again.
			done = -1;
			for (; from <= i; from++) last = (await decode(b.subarray(...samples[from]!))) ?? last;
			done = i;
			return last ?? fail();
		};
	};
	const colors = reader(color), clear = alpha && reader(alpha);
	return async (i) => paint(b, color.props, await colors(i), await clear?.(i), premultiplied);
}
