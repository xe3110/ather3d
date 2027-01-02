// 3D textures: smoke, scans, noise. The backends know nothing of them: one makes an empty texture, and this puts a 3D one
// in its place.
import type { ResourceHandle, SceneGraph, TextureData, TextureFilter, TextureWrap } from '../core/index.ts';
import { effects, type RenderEffect } from '../shading/index.ts';
import { adoptTexture, type Renderer } from './index.ts';

export interface VolumeTextureOptions {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	/** `depth` images one after another, each from its first row. */
	readonly data: Uint8Array | Uint16Array;
	/** `'r8unorm'` (default) is one byte a cell, read as red; `'rgba16float'` takes half floats. */
	readonly format?: 'r8unorm' | 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba16float';
	/** Between cells: blended (`'linear'`, default), or the nearest one. */
	readonly filter?: TextureFilter;
	/** Past its sides, on all three axes (default `'clamp-to-edge'`). */
	readonly wrap?: TextureWrap;
}
export interface VolumeTexture extends Disposable {
	/** A custom material's `baseColorTexture` or `alphaTexture`, which its shader samples at a `vec3f` from 0 to 1 (`sampleTexture()`). */
	readonly texture: ResourceHandle<TextureData>;
	/** Uploads `data` again after you changed it, or other data of the same size. */
	update(data?: VolumeTextureOptions['data']): void;
	dispose(): void;
}

interface Internals {
	readonly _device?: {
		createTexture(d: object): { createView(d: object): unknown; destroy(): void };
		readonly queue: { writeTexture(to: object, data: ArrayBufferView, layout: object, size: readonly number[]): void };
	} | null;
	readonly _gpuTextures?: Map<number, ReturnType<NonNullable<Internals['_device']>['createTexture']>>;
	readonly _gpuTextureViews?: Map<number, unknown>;
	readonly _gl?: WebGL2RenderingContext | null;
	readonly _glTextures?: ReadonlyMap<number, WebGLTexture>;
}

/** Declares a 3D texture where the compiler, which knows flat ones and cubes, wrote a cube. */
const volumes: RenderEffect = {
	frame() {},
	draw: () => null,
	post(src, wgsl, graph) {
		for (const { slot, cube } of graph.textures ?? []) if (cube === '3d') src = wgsl ? src.replace(`${slot}Tex: texture_cube`, `${slot}Tex: texture_3d`) : src.replace(`samplerCube u_${slot}Tex`, `highp sampler3D u_${slot}Tex`);
		return src;
	},
};

/**
 * A 3D texture, for custom materials: typed graphs, or your own shaders, which declare it `texture_3d<f32>` and `sampler3D`.
 * It has no mipmaps. Both backends have them, up to 2048 cells a side.
 */
export function createVolumeTexture(scene: SceneGraph, renderer: Renderer, options: VolumeTextureOptions): VolumeTexture {
	const { width, height, depth, format = 'r8unorm', filter = 'linear', wrap = 'clamp-to-edge' } = options, channels = format === 'r8unorm' ? 1 : 4, half = format === 'rgba16float', bytes = channels * (half ? 2 : 1);
	let data = options.data;
	const check = (): void => {
		if (data.length !== width * height * depth * channels || data.BYTES_PER_ELEMENT !== bytes / channels) throw new Error(`ather3d: a ${width} × ${height} × ${depth} ${format} texture takes ${width * height * depth * channels} ${half ? '16' : '8'}-bit values`);
	};
	check();
	if (!effects.includes(volumes)) effects.push(volumes);
	const t: TextureData = { width, height, format: half ? format : 'rgba8unorm', data: new Uint8Array(0), cube: '3d', magFilter: filter, minFilter: filter, wrapS: wrap, wrapT: wrap };
	const inner = renderer.backend as unknown as Internals, { cube: _, ...flat } = t;
	const ref = renderer.backend.createTexture({ ...flat, width: 1, height: 1, label: 'volume', usage: 'sampled', format: 'rgba8unorm', initialData: new Uint8Array(4) });
	const write = (): void => {
		const { _device: device, _gl: gl } = inner;
		if (gl) {
			const T = gl.TEXTURE_3D;
			gl.bindTexture(T, inner._glTextures!.get(ref.id)!);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
			gl.texSubImage3D(T, 0, 0, 0, 0, width, height, depth, channels > 1 ? gl.RGBA : gl.RED, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, data);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		} else device?.queue.writeTexture({ texture: inner._gpuTextures!.get(ref.id) }, data, { bytesPerRow: width * bytes, rowsPerImage: height }, [width, height, depth]);
	};
	const make = (): void => {
		const { _device: device, _gl: gl } = inner;
		if (gl) {
			// The texture made for it was bound as a flat one, which it stays: another takes its place.
			const T = gl.TEXTURE_3D, tex = gl.createTexture()!, textures = inner._glTextures as Map<number, WebGLTexture>, side = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirrored-repeat' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE, by = filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
			gl.deleteTexture(textures.get(ref.id)!);
			textures.set(ref.id, tex);
			gl.bindTexture(T, tex);
			gl.texStorage3D(T, 1, half ? gl.RGBA16F : channels < 4 ? gl.R8 : format === 'rgba8unorm' ? gl.RGBA8 : gl.SRGB8_ALPHA8, width, height, depth);
			for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(T, k, side);
			for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(T, k, by);
		} else if (device) {
			const tex = device.createTexture({ label: 'volume', dimension: '3d', size: [width, height, depth], format, usage: 6 });
			inner._gpuTextures!.get(ref.id)?.destroy();
			inner._gpuTextures!.set(ref.id, tex);
			inner._gpuTextureViews!.set(ref.id, tex.createView({ dimension: '3d' }));
		}
		write();
	};
	make();
	const texture = adoptTexture(scene, renderer, 'volume', t, ref, data.byteLength, make);
	const dispose = (): void => texture.release();
	return {
		texture,
		update(next = data) {
			data = next;
			check(), write();
		},
		dispose,
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]: dispose,
	};
}
