// Solid letters in any script: the browser draws the words, joined, stacked and ordered as they should be, and their
// edges are followed. So it takes every font the browser does, and no layout code is shipped.
import type { GeometryData } from '../core/index.ts';
import { solidLetters, type Point, type SolidOptions } from './letters.ts';
import { outlinesOf } from './outline.ts';
import { drawWords, type WordOptions } from './raster.ts';

export interface TraceOptions extends WordOptions, SolidOptions {}

/**
 * `text` as a mesh, its middle at the origin: `createTextGeometry()` for every script and font the browser can draw.
 * Raise `resolution` for finer curves; below 320, some systems draw letters slightly bolder than their font has them. Needs a canvas: a browser's, or `options.canvas`.
 */
export function traceTextGeometry(text: string, options: TraceOptions = {}): GeometryData {
	// Grey: Android covers more of a white letter's edge pixels than the letter does, and less of a black one's.
	const { size = 1, font: _f, align: _a, maxWidth: _m, resolution = 128, canvas: _c, ...rest } = options, { data, w, h, px } = drawWords(text, { ...options, resolution }, '#808080');
	return solidLetters([outlinesOf(data, w, h, 0.15).map((loop) => loop.map(([x, y]): Point => [((x - w / 2) / px) * size, ((h / 2 - y) / px) * size]))], rest);
}
