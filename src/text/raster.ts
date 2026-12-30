// Words drawn by the browser: its fonts, its line of every script, its emoji.

export interface WordOptions {
	/** Height of a line, in world units (default 1). */
	readonly size?: number;
	/** CSS font families, with a style or weight before them if any: `'italic 700 Georgia, serif'` (default `'sans-serif'`). Load web fonts first: `await document.fonts.load('16px Inter')`. */
	readonly font?: string;
	readonly align?: 'left' | 'center' | 'right';
	/** Longest line, in world units: longer ones break at spaces (default: only at line breaks). */
	readonly maxWidth?: number;
	/** Pixels to the height of a line (default 64; traced letters: 128): more for text seen close up. */
	readonly resolution?: number;
	/** Where to draw the letters (default: a canvas of its own). Outside a browser, one from a canvas package. */
	readonly canvas?: OffscreenCanvas | HTMLCanvasElement;
}

/** @internal `words` in white (or `ink`), `px` pixels to a line. */
export function drawWords(words: string, options: WordOptions, ink = '#fff'): { data: Uint8Array<ArrayBuffer>; w: number; h: number; px: number } {
	const { size = 1, font = 'sans-serif', align = 'center', maxWidth = Infinity, resolution = 64 } = options;
	const canvas = options.canvas ?? (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : document.createElement('canvas'));
	const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
	// Style and weight go before the size, families after it.
	const [, style, family] = /^((?:(?:italic|oblique|bold|\d+) )*)(.*)$/.exec(font)!;
	const measure = (px: number): { lines: string[]; w: number } => {
		ctx.font = `${style}${px * 0.8}px ${family}`;
		const lines = words.split('\n').flatMap((line) => {
			const out = [''];
			for (const word of line.split(/(?<=\s)/)) {
				const last = out[out.length - 1]!;
				if (last && ctx.measureText((last + word).trimEnd()).width > (maxWidth / size) * px) out.push(word);
				else out[out.length - 1] = last + word;
			}
			return out.map((l) => l.trimEnd());
		});
		// Room at the sides for letters that lean out of their box.
		return { lines, w: Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + px * 0.4) };
	};
	let px = resolution, { lines, w } = measure(px);
	// No bigger than any GPU takes.
	const over = Math.max(w, lines.length * px) / 4096;
	if (over > 1) ({ lines, w } = measure((px = Math.floor(px / over))));
	const h = lines.length * px;
	canvas.width = w;
	canvas.height = h;
	// Resizing a canvas resets its context.
	ctx.font = `${style}${px * 0.8}px ${family}`;
	ctx.fillStyle = ink;
	ctx.textBaseline = 'middle';
	ctx.textAlign = align;
	lines.forEach((l, i) => ctx.fillText(l, align === 'left' ? px * 0.2 : align === 'right' ? w - px * 0.2 : w / 2, (i + 0.5) * px));
	return { data: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer), w, h, px };
}
