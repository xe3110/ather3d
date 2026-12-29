// Decoding the image files that model loaders meet.
import type { TextureData } from '../core/index.ts';

/** Decodes an image file to 8-bit sRGB: with the browser's decoder, or with ather3d's own (./image.ts, loaded on demand) where there is none. */
export async function decodeImageFile(bytes: Uint8Array, mimeType?: string): Promise<TextureData> {
	// Outside the browser (Node, workers without a canvas): ather3d's own PNG and JPEG decoders.
	if (typeof createImageBitmap !== 'function' || (typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined')) return (await import('./image.ts')).decodeImage(bytes);
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	const blob = new Blob([copy], mimeType ? { type: mimeType } : {});
	const bitmap = await createImageBitmap(blob);
	try {
		const w = bitmap.width;
		const h = bitmap.height;
		const canvas =
			typeof OffscreenCanvas !== 'undefined'
				? new OffscreenCanvas(w, h)
				: Object.assign(document.createElement('canvas'), { width: w, height: h });
		const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!ctx) throw new Error('ather3d: failed to create 2D canvas for image decode');
		ctx.drawImage(bitmap, 0, 0);
		const imgData = ctx.getImageData(0, 0, w, h);
		return {
			width: w,
			height: h,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
			generateMipmaps: true,
		};
	} finally {
		bitmap.close();
	}
}
