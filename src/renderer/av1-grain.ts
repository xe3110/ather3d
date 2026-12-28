// What few AV1 pictures use, for ./av1.ts: film grain that is added after decoding, and pictures stored narrower than shown.
import type { AV1Picture, Numbers } from './av1.ts';

type MakeNumbers = (lengths: string, bits: string) => Numbers;
const { min, max, floor } = Math;

/** The noise's 2048 random numbers (in fours), then the enlarging filter's first 33 of 64 positions. */
const read = (numbers: MakeNumbers): Numbers => numbers('fjhhgghfjejhkjicjijghjgjiihhihfjjjihdjiijgjiihjhjijhjjbhhhjfigjgeijdgjihhgijjhjjjififhhihhiihhfgghjihfjifigjijhhjhkijieigjifekkigijhfjajigijiihihhjhkfchijihgidjghiiiihfgigiihijhgjhhhiihjgkiijjijiiiijihhiihhjgichffjjekejjjeigiigiihhkijihijhjehgiiijkafkhijkjijijgjjikhhhibighiihijhiigjjjijiigcjihgghgjjjihhihhhghihiigiijjichhjggjgfjhhfgjiiihejkhijhfjihhijhjjijijjgjjhjfgjkijjgeijiggiiejjjfigiiiiihghjkhhijjihhjfjhhjjiiijijjjjjihjhjifkjijjjjjjghgjijjgiijkiiijkkjdihiieihgigejhfihjiihiiiijghjiijijjgjigiigkhkgeiikhjjigjdcgjijiiijeigjfhigiiigjgiiihhihjjeifjjfhgjhijieiijhkiiiihkjkihigghhiifgggghfiijjiigjhjjjgikijkigjkgjjihjhjjhijjhijjehgihjjhhfdhiiijjjfjhijjijejgigiijihgihhckikkiiiihjjhjhifijgjikickiijicehjhiiijhhgihiihhhhiiejihjhigifiijfhgifjijjjijjiijjjjjjhhidiigjjijiihhjiihjfiijhjgicijiiifehfhfehikgekefghhhjfjhjiihgijijkjijjfjgkgihifhfffggfhiigiijjhijgigijijhighiihjjiggjgjghijiihjgjhjihijjifkkkgijjfigihjjjijikieiiijiiihcifiihigihfihjhjhgkijijejiihjhijiijjhgiiigijjjjjhihehhijjfiijghijijhhjjkiiigjhjjkjjgiiiiihiihihiikhicfhjkkjiihifhggifgiiijijjhjfjhkfijjijjijihhijgihgjijffijdjhijihjikhjijijiegefkihiigjiijfihfihjhkgggihhijijiifjhjihjijbiijjihghiigiiikjjggiiihgkihjhjghiijefiijiihjijgejjjikfjjjhijjihgfjhfjhjhfiiiiihjjfhighjjhjjghiidjgihiiijhjiigdhiigjjjjjiieikiigjhhjfjgigghhhhghjgijghjiihhghghjikighaijghijihjhifjhhdifjihhhiheiijiijjijggjihjjjjiijfghhahjiggjjhijgheghjahiijjgjhicigjhkjhiefiejjhkgjkjjiiihijkiejhhjgjjhfijikkjijjiihihjhjjihijijjjijgijhhijiiiiijghhhjjighgiihgijidjhjhggjjiijjhhakkifiihjijjijhiihjjjeiigjkjhiikifihjjijhjjhkjjifbhejiikjjgfigihjiiiijjjiihjkjigiiikiehhfhjjfkiijhdjiiiiggjifjijijeifiijihhjighjjjjgjhfigiijjjihiiihjihjgkigiijjjggijijhghkhjikjfhhkiiiiikjihhjjiihjgkiijhighhiijigijihijhgihikjjjhiigijfihjihjiejdjjijggiibeifjjjhjkhihhhhjjjijhhihjhiijihhiijjijdhiiihjhiijjjgghijjgiichhjjjfiiihjeijeghhhjjjjijihkfjjkhkjhiihjjgkgjihijhkhhijjhjijjijfgjhjjgjhihijhhiijjjihedkeijijiijihfkjhgijjiigiiihhhjjififgiigijfiijjhjgjhiciijhiehaihjiiikjijihihfjhijjiiihijjhkjjgffjjhdhjjjjhjhhijhjhjhkijiigjkejihjehihgjghhhgfiejgfdiijiiaaajaaaaaabadbaaaccbdbcaaabadbaaaccbdaaaaabbdbaababadbcaacbbdbaaaabbdaabaabbdbcaacbbdbaaaabbdbaaaabcdaaaaabbdbcaacbbdbaaaaacdbaaaabcdaaaaabbdbcaaaacdbaaacbcdaaaaaacdbaaaaacdbaaaabcdacaaaacdbaaaaacdaaaaaacdbaabcacdaabaaacdbacaaaddaaaaaacdaaaaaacdbcbaaaddaacaaacdaab', 'wcZW8lb8GTWBw8hHJgts3ZDCKfdje9k2iSYj9YyoI280UZxYhZ3/RKjBiZbBaH6S6eb+cYOZoGjqdLgHcfOOnMHmkTN+I+YC5HPWmPUFKgBnF+g3mNBfulQDzFLwlCTvizEUzkm/QiB9dssIazIR6Kw+kN6RqM+DClF2pXQDQODRWPjDzkvNr5mkpkUxCel652AOQNo8VUUDNI0P0rFsgoP6imA0HEYiYUPSDKwRKQSDMSjfP79GIJRpT4kqTcB2EXZAFPNeOEAwgOKTziTq47ya/wkRm7GPNSTAeZvqIG6D79RMRfiROtXjob13tj5Rok0rarR0lQKHWTT/Cr8tHUtldc0s6MwDxOcidYZw4rKtYamRGQAVeOdcA3SOUivfM3eIx+tR/mIAtGShStQHJxrdYYDAEnz2iCgDiRglhf0FMUnaqUQzogX7lBc+RJUWzYVGvuLcQnKXhi+XacmXNCDm7kGERkKL1pss/IQW+2FuJKvvg+YlGI9eHXGSYtviC3lfDpEASLNJk2BzLObeU7z1ZXIHUHXuA2GkSQyoEBAGOCsQWyWFCAVAK+60j7eu2myecZEXGoFIFwjnuFoySnX13yQnuwniJ7KYjc7j/lEjNGFwZCqpe78rJBmgAMmmPD5guHFrrO4IMGweiZVHi4I16pxbo+XBy/5NXofbLmI5QlwENvWAeeBqqapA3OTbzieeN36Zh/sPhorA8sGEHn6hmJ2eigEKto86rxpLBeVAhgw3VPeooRYjuNy4WxonhhGPTUf0kR/RQUDmnNsWDj1yD3oI0CD4U3ozL4thiVHEZUgPgg8aPOTEbHrUiGZNXPXsYm2G3EJcqgRFC+bBCCfFiJod+SMRFv97H3AIcwT0oVAGB5L3t0RlUen7oSZ1kGaXp8IWq2/eRtQsPqiIExCzGyW4DSLhvEhcr1CJtrI15J0lmLZQ13Ydhlqvg2Zs2DlBitfQttM6tVFwnB5qwos8yg/dMR9w/XzAa/GvRJis2S/D+UDgO4CJGVdkuM75/uI0MaZI1uQHJ98XeAuGzXN9Xvm3UbWKLOuauW8gJQQhE350odnTGjn+/PleIxoaiCOP0muBFsCQDi0OUwZ50cS5GELAoAJYg+d9h4lBnKuE6n9Wl8aMP52cVCDppEbptSkJnYGCs4cJGlc8NrAZDCRwjxzHx3gKGkdogAykSoXbMCsDK6bvqgvEGg4UBe4/lzRpdjZN6dC3k8gKwlJ5Qe34ESjbrN4VuiKeVwAbtYNGugfKOl8lBKuPuN9baYVa/l5oOIG1hpPtxvOJpnxy2QJ2Bi6gNeEwhJBGawMU6iTH10SpXykDWmh5LUxGwZyXX3LjwOiZZPboZhu9au4Yt+Pgl/MMD1ILJREaQVqp0J5oIT5iGTUACCAL4nHkoftHe85TBVSR4M0lAw2OYOPj9crsDjAszJF0KDyZvKdRTq8KI+QBEaaOAAZwPOQ42hMZy8HYBinEnkVIWOSDNoFeWHW1IU7EFdBk6g3L6l3vNYCGgD3tmSMtFEpCGEwoRjiJe/PnnZa6KkerX2bmYsKNlHBw8IhZUvEhifuPLtLsucrcXv1hSXDQlLYwt6A4rhWiiQsrCVxMa5kBVOD0VecyOgY1nEhFn+s2dDNyE2gQooWqWz1GtBAHFmokT8PGIZqqt2/rlgOAaB/TyB0tv3NTsfpbxaARGtu8uv0QaMmrArlk1rJq602SUGRX6NwtGaYBrOsObW8cFPiE9tl96Cc6TK6m8m01O6tinFiEhPotgQMNexvQKYpcsLxT0dN8rMdil8kO1YemNsSSJnKSBDGSaR+QTlBbnl6lgGuV+E2AkNRiu3gNhR7UvatqzMGq9p+SWHldL0NizcBGCVdoch/wYRrIe+bHVQwmhaTiOyoL0qx96sBEbky/AgEh8os91ZASkwCut5BR0VjgBlP/Y08Juy4rLyRtPR+R/cM8lHlvf11gq1Hk1upsfO5ZAMQ05PYvRxlKD2mjtACJG5tIsiaS41kTxzXuxmwIHVNy1I7BpkBnSg6dqfcgH4sobQErwX0yULAEsi9mkJr9En/wpMUegbdlqmhaCX8l+hRFqloaUMRAqYLQJ+U6FAcjB0u0zuKp7es5lKl/RLisYGB0kEqTjrBPYDJ9wBIwmZ0ivOLdT/9NeW/21EI0g2MBAzCHkPihnGFo8TD5qg/UZ98HrKrrqpU/gATziWZ5JSBt3BanOQSoPrbScwfw4YQo/MXfAcKsUVQCfijhjCGxW4gAgSAgLAbDJtGmaGmIwA');

const round = (v: number, n: number): number => (n ? (v + (1 << (n - 1))) >> n : v);

/** Reads the film grain's parameters with `f`; returns what adds it to a picture, by the picture's own `seed`. */
export function filmGrain(numbers: MakeNumbers, f: (bits: number) => number, depth: number, mono: number, ssx: number, ssy: number, matrix: number): (picture: AV1Picture, seed: number) => void {
	/** Per plane: how strong the noise is by brightness, as points. */
	const points = (): number[][] => Array.from({ length: f(4) }, () => [f(8), f(8)]);
	const scaling: number[][][] = [points(), [], []];
	const fromLuma = mono ? 0 : f(1), some = scaling[0]!.length > 0;
	if (!mono && !fromLuma && !(ssx && ssy && !some)) (scaling[1] = points()), (scaling[2] = points());
	const used = scaling.map((s, k) => s.length > 0 || (k > 0 && fromLuma > 0));
	const scaleShift = f(2) + 8, lag = f(2), count = 2 * lag * (lag + 1);
	const weights = used.map((u, k) => (u ? Array.from({ length: count + (k && some ? 1 : 0) }, () => f(8) - 128) : []));
	const weightShift = f(2) + 6, noiseShift = 12 - depth + f(2);
	const mix = [1, 2].map((k) => (scaling[k]!.length ? [f(8) - 128, f(8) - 128, (f(9) - 256) * (1 << (depth - 8))] : [0, 64, 0]));
	const overlap = f(1), restricted = f(1);

	return ({ planes, strides, width, height }, seed) => {
		let state = 0;
		const random = (n: number): number => {
			state = (state >> 1) | (((state ^ (state >> 1) ^ (state >> 3) ^ (state >> 12)) & 1) << 15);
			return state >> (16 - n);
		};
		const next = read(numbers), gauss = Int16Array.from({ length: 2048 }, () => next() * 4);
		const middle = 128 << (depth - 8), low = -middle, high = middle - 1, top = 2 * middle - 1;
		const limit = (v: number): number => max(low, min(high, v));

		// A piece of noise per plane, where each number depends on the ones before it.
		const pieces = planes.map((_, k) => {
			const w = k && ssx ? 44 : 82, h = k && ssy ? 38 : 73, g = new Int32Array(w * h), by = weights[k]!;
			state = seed ^ [0, 0xb524, 0x49d8][k]!;
			if (used[k]) for (let i = 0; i < g.length; i++) g[i] = round(gauss[random(11)]!, noiseShift);
			return { w, h, g, by };
		});
		pieces.forEach(({ w, h, g, by }, k) => {
			if (!used[k]) return;
			const luma = pieces[0]!;
			for (let y = 3; y < h; y++)
				for (let x = 3; x < w - 3; x++) {
					let sum = 0;
					for (let i = 0; i < count; i++) sum += by[i]! * g[(y - lag + floor(i / (2 * lag + 1))) * w + x - lag + (i % (2 * lag + 1))]!;
					if (k && some) {
						let v = 0;
						for (let i = 0; i <= ssy; i++) for (let j = 0; j <= ssx; j++) v += luma.g[(((y - 3) << ssy) + 3 + i) * luma.w + ((x - 3) << ssx) + 3 + j]!;
						sum += by[count]! * round(v, ssx + ssy);
					}
					g[y * w + x] = limit(g[y * w + x]! + round(sum, weightShift));
				}
		});

		const strengths = planes.map((_, k) => {
			const s = scaling[fromLuma ? 0 : k]!, lut = new Int32Array(257);
			if (!s.length) return lut;
			lut.fill(s[0]![1]!, 0, s[0]![0]!);
			for (let i = 0; i < s.length - 1; i++) {
				const [x0, y0] = s[i] as [number, number], [x1, y1] = s[i + 1] as [number, number], dx = x1 - x0, slope = (y1 - y0) * floor((65536 + (dx >> 1)) / dx);
				for (let x = 0; x < dx; x++) lut[x0 + x] = y0 + ((x * slope + 32768) >> 16);
			}
			const last = s[s.length - 1]!;
			lut.fill(last[1]!, last[0]!);
			return lut;
		});
		const strength = (k: number, v: number): number => {
			const lut = strengths[k]!, n = depth - 8, x = v >> n, a = lut[x]!;
			return n && x < 255 ? a + round((lut[x + 1]! - a) * (v - (x << n)), n) : a;
		};

		// Squares of 32x32 pixels from random places of the piece, blended where they overlap by 2.
		const noise = planes.map((_, k) => {
			const sx = k && ssx, sy = k && ssy, w = (width + sx) >> sx, h = (height + sy) >> sy, out = new Int32Array(w * h), { g, w: pw } = pieces[k]!;
			const blend = (old: number, v: number, i: number, half: number): number => limit(round(half ? old * 23 + v * 22 : i ? old * 17 + v * 27 : old * 27 + v * 17, 5));
			let before = new Int32Array(0);
			for (let n = 0; n * 32 < height; n++) {
				state = seed ^ (((n * 37 + 178) & 255) << 8) ^ ((n * 173 + 105) & 255);
				const rows = 34 >> sy, stripe = new Int32Array(rows * (w + 34)), S = w + 34, wide = 32 >> sx, high = 32 >> sy;
				for (let x = 0; x * 32 < width; x++) {
					const r = random(8), ox = sx ? 6 + (r >> 4) : 9 + (r >> 4) * 2, oy = sy ? 6 + (r & 15) : 9 + (r & 15) * 2;
					for (let i = 0; i < rows; i++)
						for (let j = 0; j < 34 >> sx; j++) {
							const o = i * S + x * wide + j, v = g[(oy + i) * pw + ox + j]!;
							stripe[o] = overlap && x && j < 2 >> sx ? blend(stripe[o]!, v, j, sx) : v;
						}
				}
				for (let i = 0; i < high && n * high + i < h; i++)
					for (let x = 0; x < w; x++) {
						const v = stripe[i * S + x]!;
						out[(n * high + i) * w + x] = overlap && n && i < 2 >> sy ? blend(before[(high + i) * S + x]!, v, i, sy) : v;
					}
				before = stripe;
			}
			return out;
		});

		const least = restricted ? 16 << (depth - 8) : 0, most = [235, matrix ? 240 : 235].map((v) => (restricted ? v << (depth - 8) : top));
		const luma = planes[0]!;
		// Color first: its noise depends on the brightness without noise.
		for (let k = planes.length - 1; k >= 0; k--) {
			if (!used[k]) continue;
			const d = planes[k]!, S = strides[k]!, sx = k && ssx, sy = k && ssy, w = (width + sx) >> sx, h = (height + sy) >> sy, [own, byLuma, plus] = (mix[k - 1] ?? []) as [number, number, number];
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					const v = d[y * S + x]!;
					let at = v;
					if (k) {
						const o = (y << sy) * strides[0]! + (x << sx);
						at = sx ? (luma[o]! + luma[o + ((x << sx) + 1 < width ? 1 : 0)]! + 1) >> 1 : luma[o]!;
						if (!fromLuma) at = max(0, min(top, ((at * byLuma + v * own) >> 6) + plus));
					}
					d[y * S + x] = max(least, min(most[k ? 1 : 0]!, v + round(strength(k, at) * noise[k]![y * w + x]!, scaleShift)));
				}
		}
	};
}

/** Returns what stretches a plane's rows from `w` to `toW` samples, with an 8-tap filter. */
export function enlarger(numbers: MakeNumbers) {
	const next = read(numbers), taps = new Int32Array(512);
	for (let i = 0; i < 2048; i++) next();
	for (let i = 0; i < 264; i++) taps[i] = next() + (i > 7 ? taps[i - 8]! : 0);
	for (let i = 264; i < 512; i++) taps[i] = taps[(64 - (i >> 3)) * 8 + 7 - (i & 7)]!;
	return (from: Uint16Array, stride: number, to: Uint16Array, toStride: number, rows: number, w: number, toW: number, last: number, top: number): void => {
		const step = floor((w * 16384 + (toW >> 1)) / toW), off = toW * step - w * 16384;
		const start = (Math.trunc((-(toW - w) * 8192 + (toW >> 1)) / toW) + 128 - Math.trunc(off / 2)) & 16383;
		for (let y = 0; y < rows; y++)
			for (let x = 0; x < toW; x++) {
				const at = start - 16384 + x * step, px = at >> 14, t = ((at & 16383) >> 8) * 8;
				let sum = 64;
				for (let k = 0; k < 8; k++) sum += from[y * stride + max(0, min(last, px + k - 3))]! * taps[t + k]!;
				to[y * toStride + x] = max(0, min(top, sum >> 7));
			}
	};
}
