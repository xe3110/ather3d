import type { ResourceHandle, SceneGraph, TextureData } from '../core/index.ts';
import { encodeF16 } from '../hal/index.ts';
import { createMat4 } from '../math/index.ts';
import { createPrefilterShaders, FRAME_LAYOUT } from '../shading/index.ts';
import { adoptTexture, uploadTexture, type Renderer } from './index.ts';

export interface PrefilterOptions {
	/**
	 * Face size of the result, a power of two from 32 to 1024. Default: the source's detail (a quarter of an
	 * equirectangular image's width, or a cube's face size), from 64 up to 256, or 128 when the blur runs on the CPU.
	 * Each halving down to 16 is one roughness level, so small sizes blur low roughness more.
	 */
	readonly size?: number;
	/** Blur on the CPU even when the GPU could (default `false`). The headless backend always does. */
	readonly cpu?: boolean;
}

/** GGX samples per texel, on the GPU and the CPU alike (the shader hardcodes it too). */
const SAMPLES = 64;

/**
 * Prefilters an environment for image-based lighting, like Three.js's `PMREMGenerator`: the result is an
 * `rgba16float` cube whose mip levels hold the environment's reflection at rising roughness (GGX, from
 * mirror at level 0 to fully rough at the 16×16 level), then its diffuse irradiance (8×8 and below, from 9
 * spherical-harmonic terms). Set it as `scene.environment` or a material's `envMapTexture`; like any environment map, its shader
 * code loads on demand (see `useExtraMaps()`).
 *
 * `source` is a 2:1 equirectangular image or a cube texture (`cube: true`), in `rgba8unorm`,
 * `rgba8unorm-srgb` or `rgba16float`. Converting it to a cube, its mips and the spherical harmonics run on
 * the CPU. The GGX blur, the costly part, runs on the GPU when it can render to float textures, and
 * otherwise (or with `cpu: true`) on the CPU, with the same samples.
 *
 * A GPU-made result keeps its source cube on the CPU in half floats (about as much memory as the result takes on the GPU), and the renderer
 * filters it again by itself after a device loss, before the next frame draws.
 */
export function prefilterEnvironment(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	source: TextureData,
	options: PrefilterOptions = {},
): ResourceHandle<TextureData> {
	const b = renderer.backend;
	const onGPU = !options.cpu && b.kind !== 'headless' && b.floatRenderTargets !== false;
	const detail = source.cube ? source.width : source.width / 4;
	const size = options.size ?? Math.min(Math.max(2 ** Math.floor(Math.log2(Math.max(detail, 1))), 64), onGPU ? 256 : 128);
	if (!(size >= 32 && size <= 1024 && (size & (size - 1)) === 0)) {
		throw new Error(`ather3d: prefilterEnvironment size must be a power of two from 32 to 1024 (got ${options.size}).`);
	}
	const levels = Math.log2(size) + 1;
	// Levels 0 .. specLevels-1 are GGX reflections (roughness k / (specLevels - 1)); the rest, irradiance.
	const specLevels = levels - 4;

	const radiance = radianceCube(source, size);
	// Spherical harmonics from the 32×32 level: plenty for 9 smooth terms.
	const shLevel = Math.log2(size / 32);
	const sh = irradianceSH(radiance[shLevel]!, size >> shLevel);

	if (onGPU) {
		const out = b.createTexture({ label, width: size, height: size, format: 'rgba16float', usage: 'render-target', cube: true, mipLevelCount: levels });
		// Kept as half floats, to filter again after a device loss.
		const kept = radiance.map((l) => encodeF16(l));
		// Shaders live as long as the backend (and come back after a device loss by themselves): made once.
		const shader = b.createShader({ label: 'ather3d:prefilter', ...createPrefilterShaders() });
		const filter = (): void => {
			const src = b.createTexture({ label: `${label}:radiance`, width: size, height: size, format: 'rgba16float', usage: 'sampled', cube: true, initialData: kept[0]!, mipLevels: kept.slice(1) });
			const pipe = b.createPipeline({ label: 'ather3d:prefilter', shaderId: shader, cullMode: 'none', depthWrite: false, shadowPass: true, colorTarget: 'rgba16float', depthTest: false });
			const vb = b.createBuffer({ label: 'ather3d:fullscreenTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) });
			const ib = b.createBuffer({ label: 'ather3d:fullscreenTriIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) });
			const fu = new Float32Array(FRAME_LAYOUT.size);
			for (let j = 0; j < 9; j++) fu.set(sh.subarray(j * 3, j * 3 + 3), FRAME_LAYOUT.lights + j * 4);
			const identity = createMat4();
			for (let level = 0; level < levels; level++) {
				for (let face = 0; face < 6; face++) {
					fu.set([face, level < specLevels ? level / (specLevels - 1) : -1, size, size >> level], FRAME_LAYOUT.shadowParams);
					b.setFrameUniforms(fu, src);
					b.beginPass({ label: `${label}:L${level}F${face}`, kind: 'shadow', clearColor: [0, 0, 0, 1], colorTexture: out, colorFace: face, colorMip: level });
					b.bindPipeline(pipe);
					b.setObjectUniforms(identity, identity);
					b.bindGeometry(vb, ib, 'uint16');
					b.drawIndexed(3);
					b.endPass();
				}
			}
			b.destroyPipeline(pipe);
			b.destroyBuffer(vb);
			b.destroyBuffer(ib);
			b.destroyTexture(src);
		};
		filter();
		const data: TextureData = { width: size, height: size, format: 'rgba16float', data: new Float32Array(0), cube: true };
		return adoptTexture(scene, renderer, label, data, out, (size * size * 6 * 8 * 4) / 3, filter);
	}

	const out: Float32Array[] = [];
	for (let level = 0; level < levels; level++) {
		const w = size >> level;
		const face = new Float32Array(w * w * 24);
		if (level === 0) face.set(radiance[0]!);
		else if (level < specLevels) ggxLevel(face, w, radiance, level / (specLevels - 1));
		else irradianceLevel(face, w, sh);
		out.push(face);
	}
	return uploadTexture(scene, renderer, label, { width: size, height: size, format: 'rgba16float', data: out[0]!, mipmaps: out.slice(1), cube: true });
}

// ---- Cube directions (the WebGPU / OpenGL face table) ----

/** Unit-less direction through face `f` at `cx, cy` ∈ [-1, 1] (row 0 at cy = -1). */
function faceDir(f: number, cx: number, cy: number, o: number[]): void {
	if (f === 0) (o[0] = 1), (o[1] = -cy), (o[2] = -cx);
	else if (f === 1) (o[0] = -1), (o[1] = -cy), (o[2] = cx);
	else if (f === 2) (o[0] = cx), (o[1] = 1), (o[2] = cy);
	else if (f === 3) (o[0] = cx), (o[1] = -1), (o[2] = -cy);
	else if (f === 4) (o[0] = cx), (o[1] = -cy), (o[2] = 1);
	else (o[0] = -cx), (o[1] = -cy), (o[2] = -1);
}

/** Bilinear sample (clamped inside the face) of a 6-face level of size `w` in direction `x, y, z`. */
function sampleCube(data: Float32Array, w: number, x: number, y: number, z: number, out: number[]): void {
	const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
	let f: number, sc: number, tc: number, ma: number;
	if (ax >= ay && ax >= az) (f = x > 0 ? 0 : 1), (sc = x > 0 ? -z : z), (tc = -y), (ma = ax);
	else if (ay >= az) (f = y > 0 ? 2 : 3), (sc = x), (tc = y > 0 ? z : -z), (ma = ay);
	else (f = z > 0 ? 4 : 5), (sc = z > 0 ? x : -x), (tc = -y), (ma = az);
	const px = Math.min(Math.max(((sc / ma + 1) / 2) * w - 0.5, 0), w - 1);
	const py = Math.min(Math.max(((tc / ma + 1) / 2) * w - 0.5, 0), w - 1);
	bilinear(data, f * w * w, w, w, px, py, false, out);
}

function bilinear(data: Float32Array, base: number, w: number, h: number, px: number, py: number, wrapX: boolean, out: number[]): void {
	const x0 = Math.floor(px), y0 = Math.floor(py);
	const fx = px - x0, fy = py - y0;
	const xa = wrapX ? ((x0 % w) + w) % w : x0, xb = wrapX ? (xa + 1) % w : Math.min(x0 + 1, w - 1);
	const yb = Math.min(y0 + 1, h - 1);
	const i00 = (base + y0 * w + xa) * 4, i10 = (base + y0 * w + xb) * 4, i01 = (base + yb * w + xa) * 4, i11 = (base + yb * w + xb) * 4;
	for (let c = 0; c < 3; c++) {
		const top = data[i00 + c]! + (data[i10 + c]! - data[i00 + c]!) * fx;
		const bot = data[i01 + c]! + (data[i11 + c]! - data[i01 + c]!) * fx;
		out[c] = top + (bot - top) * fy;
	}
}

// ---- Source decoding and the radiance cube ----

function halfToFloat(h: number): number {
	const e = (h >> 10) & 31, m = h & 1023, s = h & 32768 ? -1 : 1;
	return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
}

/** The source's level 0 as linear RGBA floats. */
function linearPixels(t: TextureData): Float32Array {
	const d = t.data;
	if (t.format === 'rgba16float') {
		if (d instanceof Float32Array) return d;
		const out = new Float32Array(d.length);
		for (let i = 0; i < d.length; i++) out[i] = halfToFloat(d[i]!);
		return out;
	}
	if (t.format !== 'rgba8unorm' && t.format !== 'rgba8unorm-srgb') throw new Error(`ather3d: environment textures can't be ${t.format} (use rgba8unorm, rgba8unorm-srgb or rgba16float).`);
	const srgb = t.format === 'rgba8unorm-srgb';
	const lut = new Float32Array(256);
	for (let i = 0; i < 256; i++) {
		const v = i / 255;
		lut[i] = srgb ? (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) : v;
	}
	const out = new Float32Array(d.length);
	for (let i = 0; i < d.length; i++) out[i] = (i & 3) === 3 ? d[i]! / 255 : lut[d[i]!]!;
	return out;
}

/** The source resampled onto a `size` cube (supersampled when shrinking), then box-filtered down to 1×1. */
function radianceCube(source: TextureData, size: number): Float32Array[] {
	const px = linearPixels(source);
	const ss = Math.min(Math.max(Math.round((source.cube ? source.width : source.width / 4) / size), 1), 4);
	const level0 = new Float32Array(size * size * 24);
	const d = [0, 0, 0], c = [0, 0, 0];
	for (let f = 0; f < 6; f++) {
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				let r = 0, g = 0, bl = 0;
				for (let sy = 0; sy < ss; sy++) {
					for (let sx = 0; sx < ss; sx++) {
						faceDir(f, ((x + (sx + 0.5) / ss) / size) * 2 - 1, ((y + (sy + 0.5) / ss) / size) * 2 - 1, d);
						if (source.cube) {
							sampleCube(px, source.width, d[0]!, d[1]!, d[2]!, c);
						} else {
							const len = Math.hypot(d[0]!, d[1]!, d[2]!);
							const u = Math.atan2(d[2]!, d[0]!) / (2 * Math.PI) + 0.5;
							const v = Math.acos(Math.min(Math.max(d[1]! / len, -1), 1)) / Math.PI;
							bilinear(px, 0, source.width, source.height, u * source.width - 0.5, Math.min(Math.max(v * source.height - 0.5, 0), source.height - 1), true, c);
						}
						r += c[0]!;
						g += c[1]!;
						bl += c[2]!;
					}
				}
				const o = ((f * size + y) * size + x) * 4;
				const n = ss * ss;
				level0[o] = r / n;
				level0[o + 1] = g / n;
				level0[o + 2] = bl / n;
				level0[o + 3] = 1;
			}
		}
	}
	const chain = [level0];
	for (let w = size >> 1; w >= 1; w >>= 1) {
		const prev = chain[chain.length - 1]!, pw = w * 2;
		const next = new Float32Array(w * w * 24);
		for (let f = 0; f < 6; f++) {
			for (let y = 0; y < w; y++) {
				for (let x = 0; x < w; x++) {
					const o = ((f * w + y) * w + x) * 4;
					const i = ((f * pw + y * 2) * pw + x * 2) * 4;
					for (let ch = 0; ch < 4; ch++) next[o + ch] = (prev[i + ch]! + prev[i + 4 + ch]! + prev[i + pw * 4 + ch]! + prev[i + pw * 4 + 4 + ch]!) / 4;
				}
			}
		}
		chain.push(next);
	}
	return chain;
}

// ---- Spherical harmonics (diffuse irradiance) ----

/** Calls `fn` for every texel of a 6-face level of size `w`: its RGBA offset and unit direction, and the length of its unnormalized direction. */
function eachTexel(w: number, fn: (o: number, x: number, y: number, z: number, len: number) => void): void {
	const d = [0, 0, 0];
	for (let f = 0, o = 0; f < 6; f++) {
		for (let y = 0; y < w; y++) {
			for (let x = 0; x < w; x++, o += 4) {
				faceDir(f, ((x + 0.5) / w) * 2 - 1, ((y + 0.5) / w) * 2 - 1, d);
				const len = Math.hypot(d[0]!, d[1]!, d[2]!);
				fn(o, d[0]! / len, d[1]! / len, d[2]! / len, len);
			}
		}
	}
}

/** The 9 SH terms as polynomials of the unit direction (the order the prefilter shader uses). */
const shTerms = (x: number, y: number, z: number): number[] => [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
/** Per term, (basis constant)² × (cosine-lobe convolution ÷ π: 1, 2/3, 1/4 by band), times π. */
const SH_K = [1 / 4, 1 / 2, 1 / 2, 1 / 2, 15 / 16, 15 / 16, 5 / 64, 15 / 16, 15 / 64];

/**
 * Projects a radiance cube level onto 9 SH terms and returns, per term and channel, the factor the
 * polynomial `shTerms(n)` takes so that their sum is irradiance ÷ π at `n` (Ramamoorthi & Hanrahan).
 */
function irradianceSH(level: Float32Array, w: number): Float32Array {
	return Float32Array.from(projectSH(level, w), (v, j) => (v * SH_K[(j / 3) | 0]!) / Math.PI);
}

/** Per term and channel, the integral of the level's radiance times the polynomial `shTerms`. */
function projectSH(level: Float32Array, w: number): Float64Array {
	const L = new Float64Array(27);
	eachTexel(w, (o, x, y, z, len) => {
		const t = shTerms(x, y, z), solid = 4 / (w * w * len ** 3);
		for (let j = 0; j < 27; j++) L[j] = L[j]! + level[o + (j % 3)]! * t[(j / 3) | 0]! * solid;
	});
	return L;
}

/** The real SH basis constants of the 9 terms (Y00, Y1m, Y2m), which Three.js's coefficients include. */
const SH_Y = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];

/**
 * Projects an environment onto the 9 spherical-harmonic terms of a light probe, as Three.js's
 * `LightProbeGenerator` does: the result is the `sh` of a `{ kind: 'light-probe' }` light, 27 numbers in the order and
 * scale of Three.js's `SphericalHarmonics3`. `source` is a 2:1 equirectangular image or a cube texture (`cube: true`),
 * in `rgba8unorm`, `rgba8unorm-srgb` or `rgba16float`, read on the CPU.
 */
export function lightProbeFromEnvironment(source: TextureData): Float32Array {
	return Float32Array.from(projectSH(radianceCube(source, 32)[0]!, 32), (v, j) => v * SH_Y[(j / 3) | 0]!);
}

function irradianceLevel(face: Float32Array, w: number, sh: Float32Array): void {
	eachTexel(w, (o, x, y, z) => {
		const t = shTerms(x, y, z);
		for (let c = 0; c < 3; c++) {
			let e = 0;
			for (let j = 0; j < 9; j++) e += sh[j * 3 + c]! * t[j]!;
			face[o + c] = Math.max(e, 0);
		}
		face[o + 3] = 1;
	});
}

// ---- GGX prefiltering on the CPU (the prefilter shader's math) ----

function radicalInverse(i: number): number {
	let b = ((i << 16) | (i >>> 16)) >>> 0;
	b = (((b & 0x55555555) << 1) | ((b & 0xaaaaaaaa) >>> 1)) >>> 0;
	b = (((b & 0x33333333) << 2) | ((b & 0xcccccccc) >>> 2)) >>> 0;
	b = (((b & 0x0f0f0f0f) << 4) | ((b & 0xf0f0f0f0) >>> 4)) >>> 0;
	b = (((b & 0x00ff00ff) << 8) | ((b & 0xff00ff00) >>> 8)) >>> 0;
	return b * 2.3283064e-10;
}

function ggxLevel(face: Float32Array, w: number, radiance: Float32Array[], rough: number): void {
	const size = Math.sqrt(radiance[0]!.length / 24);
	const a2 = rough ** 4;
	const texelSA = (4 * Math.PI) / (6 * size * size);
	// Per sample, in tangent space: the half vector and its source mip level.
	const hs: number[][] = [];
	for (let i = 0; i < SAMPLES; i++) {
		const phi = (2 * Math.PI * i) / SAMPLES, xi = radicalInverse(i);
		const ct = Math.sqrt((1 - xi) / (1 + (a2 - 1) * xi)), st = Math.sqrt(1 - ct * ct);
		const dd = ct * ct * (a2 - 1) + 1;
		const pdf = a2 / (4 * Math.PI * dd * dd);
		hs.push([st * Math.cos(phi), st * Math.sin(phi), ct, Math.min(Math.max(0.5 * Math.log2(1 / (SAMPLES * pdf * texelSA)) + 1, 0), radiance.length - 1)]);
	}
	const c0 = [0, 0, 0], c1 = [0, 0, 0];
	eachTexel(w, (o, nx, ny, nz) => {
		// tx = normalize(cross(+Z, n)), ty = cross(n, tx), as in the shader (texel centers are never exactly ±Z).
		const tl = Math.hypot(nx, ny);
		const tx = -ny / tl, ty = nx / tl, tz = 0;
		const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
		let r = 0, g = 0, bl = 0, wsum = 0;
		for (const [hx, hy, hz, lod] of hs) {
			const Hx = tx * hx! + bx * hy! + nx * hz!, Hy = ty * hx! + by * hy! + ny * hz!, Hz = tz * hx! + bz * hy! + nz * hz!;
			const lx = 2 * hz! * Hx - nx, ly = 2 * hz! * Hy - ny, lz = 2 * hz! * Hz - nz;
			const nl = nx * lx + ny * ly + nz * lz;
			if (nl <= 0) continue;
			const m0 = Math.floor(lod!), m1 = Math.min(m0 + 1, radiance.length - 1), fm = lod! - m0;
			sampleCube(radiance[m0]!, size >> m0, lx, ly, lz, c0);
			sampleCube(radiance[m1]!, size >> m1, lx, ly, lz, c1);
			r += (c0[0]! + (c1[0]! - c0[0]!) * fm) * nl;
			g += (c0[1]! + (c1[1]! - c0[1]!) * fm) * nl;
			bl += (c0[2]! + (c1[2]! - c0[2]!) * fm) * nl;
			wsum += nl;
		}
		const k = 1 / Math.max(wsum, 0.0001);
		face[o] = r * k;
		face[o + 1] = g * k;
		face[o + 2] = bl * k;
		face[o + 3] = 1;
	});
}
