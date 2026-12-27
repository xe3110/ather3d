import type { SceneGraph, SceneNode, ToneMapping } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend, PipelineTextureSlot } from '../hal/index.ts';
import { createMat4 } from '../math/index.ts';
import { createRenderTarget, renderToTarget, type FrameStats, type Renderer, type RenderTarget } from '../renderer/index.ts';
import { FRAME_LAYOUT, MATERIAL_UNIFORM_FLOATS, SRGB_OUT_GLSL, SRGB_OUT_WGSL, toneMapFunction } from '../shading/index.ts';

// Passes draw a full-screen triangle through the backends' off-screen pass (the one shadow and blur passes use:
// entry points vs_shadow / fs_shadow, no depth buffer), so the post-processor adds nothing to the backends. Their
// parameters are the vec4 array the backends upload after the material's named floats (GLSL `u_uvTransforms`):
// `params[0]` to `params[3]` from `params` (`p0`, `p1` for short), and `params[4]` the texel size `[1 / width, 1 / height, width, height]`.
const PARAMS = MATERIAL_UNIFORM_FLOATS;

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

const IDENTITY = createMat4();

export interface PostPassContext {
	readonly backend: GraphicsBackend;
	readonly width: number;
	readonly height: number;
	/** The intermediate textures' format: linear HDR, or (without float render targets) tone-mapped linear color in sRGB textures. */
	readonly format: 'rgba8unorm-srgb' | 'rgba16float';
	/** Input texture from the previous pass (or rendered scene). */
	readonly input: GPUTextureRef;
	/** Destination texture (`null` when writing directly to the canvas screen). */
	readonly output: GPUTextureRef | null;
	/** Helper that draws a fullscreen pass using a cached shader/pipeline. */
	drawQuad(spec: FullscreenQuadSpec): void;
}

export interface FullscreenQuadSpec {
	readonly key: string;
	readonly wgslBody: string;
	readonly glslBody: string;
	readonly wgslHelpers?: string;
	readonly glslHelpers?: string;
	/** Extra texture bound at slot 1 (`mrTex` / `u_mrTex`) alongside `input` at slot 0 (`baseColorTex` / `u_baseColorTex`). */
	readonly input0?: GPUTextureRef;
	readonly input1?: GPUTextureRef;
	/** Override output target (`undefined` uses `ctx.output`; `null` draws to screen). */
	readonly output?: GPUTextureRef | null;
	/** Up to 16 numbers, read as 4 `vec4`s (WGSL `mat.params[i]`, GLSL `params[i]`, i from 0 to 3). */
	readonly params?: readonly number[];
	/** Shorthands: `params` 0 to 3 (`p0`) and 4 to 7 (`p1`). */
	readonly params0?: readonly [number, number, number, number];
	readonly params1?: readonly [number, number, number, number];
}

export interface PostPass {
	readonly name: string;
	enabled: boolean;
	/** Whether this pass already performs tone mapping + sRGB output. */
	readonly outputsSRGB?: boolean;
	execute(ctx: PostPassContext): void;
	resize?(width: number, height: number, format: 'rgba8unorm-srgb' | 'rgba16float', backend: GraphicsBackend): void;
	dispose?(backend: GraphicsBackend): void;
}

function buildFullscreenWGSL(spec: FullscreenQuadSpec, toScreen: boolean, hasInput1: boolean): string {
	const vsName = toScreen ? 'vs_main' : 'vs_shadow';
	const fsName = toScreen ? 'fs_main' : 'fs_shadow';
	return `struct FrameDummy { v: vec4f }
struct ObjDummy { v: vec4f }
@group(0) @binding(0) var<uniform> frame: FrameDummy;
@group(2) @binding(0) var<uniform> obj: ObjDummy;
struct PostParams {
  named: array<vec4f, ${PARAMS / 4}>,
  params: array<vec4f, 5>,
}
@group(1) @binding(0) var<uniform> mat: PostParams;
@group(1) @binding(1) var baseColorTex: texture_2d<f32>;
@group(1) @binding(2) var baseColorSampler: sampler;
${hasInput1 ? '@group(1) @binding(3) var mrTex: texture_2d<f32>;\n@group(1) @binding(4) var mrSampler: sampler;' : ''}
struct VSIn {
  @location(0) pos: vec3f,
}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) uv: vec2f,
}
@vertex
fn ${vsName}(in: VSIn) -> VSOut {
  var out: VSOut;
  let keep = (frame.v.x + obj.v.x) * 1e-30;
  out.clipPos = vec4f(in.pos.xy + vec2f(keep), 0.0, 1.0);
  out.uv = vec2f(in.pos.x * 0.5 + 0.5, 0.5 - in.pos.y * 0.5);
  return out;
}
${spec.wgslHelpers ?? ''}
@fragment
fn ${fsName}(in: VSOut) -> @location(0) vec4f {
  let uv = in.uv;
  let texel = mat.params[4].xy;
  let p0 = mat.params[0];
  let p1 = mat.params[1];
${spec.wgslBody}
}`;
}

function buildFullscreenGLSL(spec: FullscreenQuadSpec, hasInput1: boolean): { vertex: string; fragment: string } {
	return {
		vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos.xy, 0.0, 1.0);
  v_uv = a_pos.xy * 0.5 + 0.5;
}`,
		fragment: `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_uvTransforms[5];
#define params u_uvTransforms
uniform sampler2D u_baseColorTex;
${hasInput1 ? 'uniform sampler2D u_mrTex;' : ''}
out vec4 fragColor;
${spec.glslHelpers ?? ''}
void main() {
  vec2 uv = v_uv;
  vec2 texel = params[4].xy;
  vec4 p0 = params[0];
  vec4 p1 = params[1];
${spec.glslBody}
}`,
	};
}

export interface PostProcessorOptions {
	readonly width: number;
	readonly height: number;
	/** Render the scene into an `'rgba16float'` linear HDR buffer before post-processing (default `true`). */
	readonly hdr?: boolean;
	/** Tone mapping applied on final output to screen when `hdr` is enabled and no `toneMapPass()` is in the chain (default `'aces'`). */
	readonly toneMapping?: ToneMapping;
	/** Exposure applied on final tone mapping (default `1`). */
	readonly exposure?: number;
}

/**
 * Composable, tree-shakeable HDR/LDR post-processing pipeline (ping-pong render targets + fullscreen passes).
 * Lives in `ather3d/postprocessing`, so apps that don't import it carry none of its code.
 */
export class PostProcessor implements Disposable {
	readonly renderer: Renderer;
	readonly hdr: boolean;
	readonly format: 'rgba8unorm-srgb' | 'rgba16float';
	toneMapping: ToneMapping;
	exposure: number;

	private _width: number;
	private _height: number;
	private _passes: PostPass[] = [];
	private _sceneTarget: RenderTarget | null = null;
	private _pingA: GPUTextureRef | null = null;
	private _pingB: GPUTextureRef | null = null;
	private _vb: GPUBufferRef;
	private _ib: GPUBufferRef;
	private readonly _pipelines = new Map<string, GPUPipelineRef>();
	private readonly _frameUniforms = new Float32Array(FRAME_LAYOUT.size);
	private readonly _matUniforms = new Float32Array(PARAMS + 20);
	private _disposed = false;

	constructor(renderer: Renderer, options: PostProcessorOptions) {
		this.renderer = renderer;
		this._width = Math.max(1, Math.floor(options.width));
		this._height = Math.max(1, Math.floor(options.height));
		this.hdr = options.hdr !== false && renderer.backend.floatRenderTargets !== false;
		this.format = this.hdr ? 'rgba16float' : 'rgba8unorm-srgb';
		this.toneMapping = options.toneMapping ?? 'aces';
		this.exposure = options.exposure ?? 1;

		const b = renderer.backend;
		this._vb = b.createBuffer({
			label: 'ather3d:postTri',
			byteLength: 96,
			usage: 'vertex',
			initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]),
		});
		this._ib = b.createBuffer({
			label: 'ather3d:postTriIdx',
			byteLength: 8,
			usage: 'index',
			initialData: new Uint16Array([0, 1, 2, 0]),
		});
		this._allocPingPong();
	}

	get width(): number {
		return this._width;
	}

	get height(): number {
		return this._height;
	}

	get passes(): readonly PostPass[] {
		return this._passes;
	}

	addPass(pass: PostPass): this {
		this._passes.push(pass);
		return this;
	}

	removePass(pass: PostPass): boolean {
		const idx = this._passes.indexOf(pass);
		if (idx === -1) return false;
		this._passes.splice(idx, 1);
		pass.dispose?.(this.renderer.backend);
		return true;
	}

	private _allocPingPong(): void {
		const b = this.renderer.backend;
		const make = (label: string): GPUTextureRef =>
			b.createTexture({
				label,
				width: this._width,
				height: this._height,
				format: this.format,
				usage: 'render-target',
				magFilter: 'linear',
				minFilter: 'linear',
				wrapS: 'clamp-to-edge',
				wrapT: 'clamp-to-edge',
			});
		this._pingA = make('ather3d:postPingA');
		this._pingB = make('ather3d:postPingB');
	}

	resize(width: number, height: number): void {
		const nw = Math.max(1, Math.floor(width));
		const nh = Math.max(1, Math.floor(height));
		if (nw === this._width && nh === this._height) return;
		this._width = nw;
		this._height = nh;
		this._sceneTarget?.resize(nw, nh);
		const b = this.renderer.backend;
		if (this._pingA) b.destroyTexture(this._pingA);
		if (this._pingB) b.destroyTexture(this._pingB);
		this._allocPingPong();
		for (const p of this._passes) p.resize?.(nw, nh, this.format, b);
	}

	private _getPipeline(spec: FullscreenQuadSpec, toScreen: boolean, hasInput1: boolean): GPUPipelineRef {
		const key = `${spec.key}|${toScreen ? 'scr' : this.format}|${hasInput1 ? 2 : 1}`;
		let pipe = this._pipelines.get(key);
		if (!pipe) {
			const b = this.renderer.backend;
			const glsl = buildFullscreenGLSL(spec, hasInput1);
			const shaderId = b.createShader({
				label: `Post:${key}`,
				wgsl: buildFullscreenWGSL(spec, toScreen, hasInput1),
				glslVertex: glsl.vertex,
				glslFragment: glsl.fragment,
			});
			const slots: PipelineTextureSlot[] = [
				{ slot: 0, glslName: 'u_baseColorTex', fallback: 'white' },
				...(hasInput1 ? [{ slot: 1, glslName: 'u_mrTex', fallback: 'white' as const }] : []),
			];
			pipe = b.createPipeline({
				label: `PostPipe:${key}`,
				shaderId,
				cullMode: 'none',
				depthWrite: false,
				depthTest: false,
				shadowPass: !toScreen,
				shadowMaterial: !toScreen,
				receiveShadows: false,
				materialTextures: slots,
				...(toScreen ? {} : { colorTarget: this.format }),
			});
			this._pipelines.set(key, pipe);
		}
		return pipe;
	}

	private _drawQuad(spec: FullscreenQuadSpec, defaultInput: GPUTextureRef, defaultOutput: GPUTextureRef | null): void {
		const b = this.renderer.backend;
		const in0 = spec.input0 ?? defaultInput;
		const in1 = spec.input1;
		const out = spec.output === undefined ? defaultOutput : spec.output;
		const toScreen = out === null;
		const pipe = this._getPipeline(spec, toScreen, !!in1);
		const mu = this._matUniforms;
		mu.fill(0);
		if (spec.params) mu.set(spec.params.slice(0, 16), PARAMS);
		if (spec.params0) mu.set(spec.params0, PARAMS);
		if (spec.params1) mu.set(spec.params1, PARAMS + 4);
		mu.set([1 / this._width, 1 / this._height, this._width, this._height], PARAMS + 16);
		b.setFrameUniforms(this._frameUniforms);
		b.beginPass({
			label: `Post:${spec.key}`,
			kind: toScreen ? 'main' : 'shadow',
			clearColor: [0, 0, 0, 1],
			...(toScreen ? {} : { colorTexture: out }),
		});
		b.bindPipeline(pipe);
		b.setObjectUniforms(IDENTITY, IDENTITY);
		b.setMaterialUniforms(mu, in0, in1 ?? null);
		b.bindGeometry(this._vb, this._ib, 'uint16');
		b.drawIndexed(3);
		b.endPass();
	}

	render(scene: SceneGraph, cameraNode: SceneNode, aspect = this._width / Math.max(1, this._height)): FrameStats {
		if (!this._sceneTarget) {
			this._sceneTarget = createRenderTarget(scene, this.renderer, {
				label: 'ather3d:postScene',
				width: this._width,
				height: this._height,
				format: this.hdr ? 'rgba16float' : 'rgba8unorm',
				depth: true,
			});
		}
		const stats = renderToTarget(this.renderer, scene, cameraNode, this._sceneTarget, aspect, { flipY: false });

		const active = this._passes.filter((p) => p.enabled);
		let readTex = this._sceneTarget.gpuTexture;
		let writeIdx = 0;
		// Linear until a pass encodes for the screen (tone mapping, or just sRGB without float targets).
		let srgbDone = false;

		for (let i = 0; i < active.length; i++) {
			const pass = active[i]!;
			const isLast = i === active.length - 1;
			const canWriteScreen = isLast && (srgbDone || !!pass.outputsSRGB);
			const outTex = canWriteScreen ? null : (writeIdx === 0 ? this._pingA! : this._pingB!);
			const ctx: PostPassContext = {
				backend: this.renderer.backend,
				width: this._width,
				height: this._height,
				format: this.format,
				input: readTex,
				output: outTex,
				drawQuad: (spec) => this._drawQuad(spec, readTex, outTex),
			};
			pass.execute(ctx);
			if (pass.outputsSRGB) srgbDone = true;
			if (!canWriteScreen) {
				readTex = outTex!;
				writeIdx ^= 1;
			}
		}

		// To the screen: tone-mapped and sRGB-encoded (linear HDR), or sRGB-encoded (already tone-mapped).
		if (!srgbDone) {
			const finalPass = this.hdr ? toneMapPass({ toneMapping: this.toneMapping, exposure: this.exposure }) : gammaPass();
			finalPass.execute({
				backend: this.renderer.backend,
				width: this._width,
				height: this._height,
				format: this.format,
				input: readTex,
				output: null,
				drawQuad: (spec) => this._drawQuad(spec, readTex, null),
			});
		}

		return stats;
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		const b = this.renderer.backend;
		for (const p of this._passes) p.dispose?.(b);
		this._passes.length = 0;
		this._sceneTarget?.dispose();
		this._sceneTarget = null;
		if (this._pingA) b.destroyTexture(this._pingA);
		if (this._pingB) b.destroyTexture(this._pingB);
		this._pingA = null;
		this._pingB = null;
		for (const pipe of this._pipelines.values()) b.destroyPipeline(pipe);
		this._pipelines.clear();
		b.destroyBuffer(this._vb);
		b.destroyBuffer(this._ib);
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** sRGB-encodes tone-mapped linear color for the screen. */
function gammaPass(): PostPass {
	return {
		name: 'gamma',
		enabled: true,
		outputsSRGB: true,
		execute(ctx) {
			ctx.drawQuad({
				key: 'gamma',
				wgslHelpers: SRGB_OUT_WGSL,
				glslHelpers: SRGB_OUT_GLSL,
				wgslBody: `  let c = textureSample(baseColorTex, baseColorSampler, uv);
  return vec4f(srgbOut(c.rgb), c.a);`,
				glslBody: `  vec4 c = texture(u_baseColorTex, uv);
  fragColor = vec4(srgbOut(c.rgb), c.a);`,
			});
		},
	};
}

/** Converts linear HDR input to display sRGB using any `ToneMapping` operator and exposure. */
export function toneMapPass(options: { readonly toneMapping?: ToneMapping; readonly exposure?: number } = {}): PostPass {
	const mode = options.toneMapping ?? 'aces';
	const exposure = options.exposure ?? 1;
	return {
		name: 'toneMap',
		enabled: true,
		outputsSRGB: true,
		execute(ctx) {
			ctx.drawQuad({
				key: `tonemap:${mode}`,
				params0: [exposure, 0, 0, 0],
				wgslHelpers: `${toneMapFunction(mode, true, false)}\n${SRGB_OUT_WGSL}`,
				glslHelpers: `${toneMapFunction(mode, false, false)}\n${SRGB_OUT_GLSL}`,
				wgslBody: `  let c = textureSample(baseColorTex, baseColorSampler, uv);
  let mapped = acesToneMap(c.rgb * p0.x);
  return vec4f(srgbOut(mapped), c.a);`,
				glslBody: `  vec4 c = texture(u_baseColorTex, uv);
  vec3 mapped = acesToneMap(c.rgb * p0.x);
  fragColor = vec4(srgbOut(mapped), c.a);`,
			});
		},
	};
}

const BLOOM_BLUR_WGSL = `  var acc = vec3f(0.0);
  var wsum = 0.0;
  let step = vec2f(p0.x, p0.y) * texel;
  for (var i = -4; i <= 4; i = i + 1) {
    let k = exp(-f32(i * i) * 0.125);
    acc = acc + textureSample(baseColorTex, baseColorSampler, clamp(uv + step * f32(i), vec2f(0.0), vec2f(1.0))).rgb * k;
    wsum = wsum + k;
  }
  return vec4f(acc / wsum, 1.0);`;
const BLOOM_BLUR_GLSL = `  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  vec2 st = p0.xy * texel;
  for (int i = -4; i <= 4; i++) {
    float k = exp(-float(i * i) * 0.125);
    acc += texture(u_baseColorTex, clamp(uv + st * float(i), vec2(0.0), vec2(1.0))).rgb * k;
    wsum += k;
  }
  fragColor = vec4(acc / wsum, 1.0);`;
/** Halves the input with 4 bilinear taps (16 texels); with `p0.y` 1, keeps only light above the threshold `p0.z`. */
const BLOOM_DOWN_WGSL = `  let d = p0.x * texel;
  var c = (textureSample(baseColorTex, baseColorSampler, uv + vec2f(-d.x, -d.y)).rgb + textureSample(baseColorTex, baseColorSampler, uv + vec2f(d.x, -d.y)).rgb
    + textureSample(baseColorTex, baseColorSampler, uv + vec2f(-d.x, d.y)).rgb + textureSample(baseColorTex, baseColorSampler, uv + d).rgb) * 0.25;
  if (p0.y > 0.5) {
    let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = c * (max(lum - p0.z, 0.0) / max(lum, 1e-4));
  }
  return vec4f(c, 1.0);`;
const BLOOM_DOWN_GLSL = `  vec2 d = p0.x * texel;
  vec3 c = (texture(u_baseColorTex, uv - d).rgb + texture(u_baseColorTex, uv + vec2(d.x, -d.y)).rgb
    + texture(u_baseColorTex, uv + vec2(-d.x, d.y)).rgb + texture(u_baseColorTex, uv + d).rgb) * 0.25;
  if (p0.y > 0.5) {
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= max(lum - p0.z, 0.0) / max(lum, 1e-4);
  }
  fragColor = vec4(c, 1.0);`;
/** The bloom levels' textures: level `i` is 2^(i+1) times smaller than the screen. */
const BLOOM_LEVELS = 4;

/**
 * HDR bloom: light above `threshold` is blurred at half, quarter, eighth and sixteenth resolution, and the levels
 * are added back up and onto the image, so the glow is wide and soft at any screen size. `radius` widens each
 * level's blur; `strength` scales the glow.
 */
export function bloomPass(options: { readonly threshold?: number; readonly strength?: number; readonly radius?: number } = {}): PostPass {
	const threshold = options.threshold ?? 1.0;
	const strength = options.strength ?? 0.6;
	const radius = options.radius ?? 1;
	let a: GPUTextureRef[] = [];
	let b: GPUTextureRef[] = [];
	let tw = 0;
	let th = 0;
	const release = (backend: GraphicsBackend): void => {
		for (const t of [...a, ...b]) backend.destroyTexture(t);
		a = [];
		b = [];
	};
	const ensure = (ctx: PostPassContext): void => {
		if (a.length && tw === ctx.width && th === ctx.height) return;
		release(ctx.backend);
		tw = ctx.width;
		th = ctx.height;
		for (let i = 0; i < BLOOM_LEVELS; i++) {
			const width = Math.max(1, Math.ceil(tw / 2 ** (i + 1)));
			const height = Math.max(1, Math.ceil(th / 2 ** (i + 1)));
			const make = (label: string) => ctx.backend.createTexture({ label, width, height, format: ctx.format, usage: 'render-target', magFilter: 'linear', minFilter: 'linear', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
			a.push(make(`ather3d:bloomA${i}`));
			b.push(make(`ather3d:bloomB${i}`));
		}
	};
	return {
		name: 'bloom',
		enabled: true,
		execute(ctx) {
			ensure(ctx);
			// Offsets are in screen texels (the shaders' `texel`): level i's texels are 2^(i+1) of them.
			for (let i = 0; i < BLOOM_LEVELS; i++) {
				ctx.drawQuad({ key: 'bloom:down', input0: i ? a[i - 1]! : ctx.input, output: a[i]!, params0: [2 ** i, i ? 0 : 1, threshold, 0], wgslBody: BLOOM_DOWN_WGSL, glslBody: BLOOM_DOWN_GLSL });
			}
			for (let i = 0; i < BLOOM_LEVELS; i++) {
				const step = radius * 2 ** (i + 1);
				ctx.drawQuad({ key: 'bloom:blur', input0: a[i]!, output: b[i]!, params0: [step, 0, 0, 0], wgslBody: BLOOM_BLUR_WGSL, glslBody: BLOOM_BLUR_GLSL });
				ctx.drawQuad({ key: 'bloom:blur', input0: b[i]!, output: a[i]!, params0: [0, step, 0, 0], wgslBody: BLOOM_BLUR_WGSL, glslBody: BLOOM_BLUR_GLSL });
			}
			// Smallest first: each level plus everything below it, upsampled.
			let acc = a[BLOOM_LEVELS - 1]!;
			for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
				ctx.drawQuad({
					key: 'bloom:add',
					input0: a[i]!,
					input1: acc,
					output: b[i]!,
					params0: [1, 0, 0, 0],
					wgslBody: `  return vec4f(textureSample(baseColorTex, baseColorSampler, uv).rgb + textureSample(mrTex, mrSampler, uv).rgb * p0.x, 1.0);`,
					glslBody: `  fragColor = vec4(texture(u_baseColorTex, uv).rgb + texture(u_mrTex, uv).rgb * p0.x, 1.0);`,
				});
				acc = b[i]!;
			}
			// Onto the image, averaged over the levels.
			ctx.drawQuad({
				key: 'bloom:composite',
				input0: ctx.input,
				input1: acc,
				output: ctx.output,
				params0: [strength / BLOOM_LEVELS, 0, 0, 0],
				wgslBody: `  let base = textureSample(baseColorTex, baseColorSampler, uv);
  let glow = textureSample(mrTex, mrSampler, uv).rgb;
  return vec4f(base.rgb + glow * p0.x, base.a);`,
				glslBody: `  vec4 base = texture(u_baseColorTex, uv);
  vec3 glow = texture(u_mrTex, uv).rgb;
  fragColor = vec4(base.rgb + glow * p0.x, base.a);`,
			});
		},
		resize(w, h, _fmt, backend) {
			if (a.length && (w !== tw || h !== th)) release(backend);
		},
		dispose(backend) {
			release(backend);
		},
	};
}

/** Fast approximate anti-aliasing (FXAA) edge smoothing pass. */
export function fxaaPass(): PostPass {
	return {
		name: 'fxaa',
		enabled: true,
		execute(ctx) {
			ctx.drawQuad({
				key: 'fxaa',
				wgslBody: `  let luma = vec3f(0.299, 0.587, 0.114);
  let rgbNW = textureSample(baseColorTex, baseColorSampler, uv + vec2f(-1.0, -1.0) * texel).rgb;
  let rgbNE = textureSample(baseColorTex, baseColorSampler, uv + vec2f(1.0, -1.0) * texel).rgb;
  let rgbSW = textureSample(baseColorTex, baseColorSampler, uv + vec2f(-1.0, 1.0) * texel).rgb;
  let rgbSE = textureSample(baseColorTex, baseColorSampler, uv + vec2f(1.0, 1.0) * texel).rgb;
  let cM = textureSample(baseColorTex, baseColorSampler, uv);
  let lNW = dot(rgbNW, luma); let lNE = dot(rgbNE, luma);
  let lSW = dot(rgbSW, luma); let lSE = dot(rgbSE, luma);
  let lM = dot(cM.rgb, luma);
  let lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  let lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  var dir = vec2f(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  let dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  let rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2f(-8.0), vec2f(8.0)) * texel;
  let rgbA = 0.5 * (textureSample(baseColorTex, baseColorSampler, uv + dir * (1.0 / 3.0 - 0.5)).rgb + textureSample(baseColorTex, baseColorSampler, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  let rgbB = rgbA * 0.5 + 0.25 * (textureSample(baseColorTex, baseColorSampler, uv + dir * -0.5).rgb + textureSample(baseColorTex, baseColorSampler, uv + dir * 0.5).rgb);
  let lB = dot(rgbB, luma);
  return vec4f(select(rgbB, rgbA, lB < lMin || lB > lMax), cM.a);`,
				glslBody: `  vec3 luma = vec3(0.299, 0.587, 0.114);
  vec3 rgbNW = texture(u_baseColorTex, uv + vec2(-1.0, -1.0) * texel).rgb;
  vec3 rgbNE = texture(u_baseColorTex, uv + vec2(1.0, -1.0) * texel).rgb;
  vec3 rgbSW = texture(u_baseColorTex, uv + vec2(-1.0, 1.0) * texel).rgb;
  vec3 rgbSE = texture(u_baseColorTex, uv + vec2(1.0, 1.0) * texel).rgb;
  vec4 cM = texture(u_baseColorTex, uv);
  float lNW = dot(rgbNW, luma); float lNE = dot(rgbNE, luma);
  float lSW = dot(rgbSW, luma); float lSE = dot(rgbSE, luma);
  float lM = dot(cM.rgb, luma);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * texel;
  vec3 rgbA = 0.5 * (texture(u_baseColorTex, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(u_baseColorTex, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture(u_baseColorTex, uv + dir * -0.5).rgb + texture(u_baseColorTex, uv + dir * 0.5).rgb);
  float lB = dot(rgbB, luma);
  fragColor = vec4((lB < lMin || lB > lMax) ? rgbA : rgbB, cM.a);`,
			});
		},
	};
}

/** Smooth radial vignette darkening toward the edges of the frame. */
export function vignettePass(options: { readonly offset?: number; readonly darkness?: number } = {}): PostPass {
	const offset = options.offset ?? 1.0;
	const darkness = options.darkness ?? 1.0;
	return {
		name: 'vignette',
		enabled: true,
		execute(ctx) {
			ctx.drawQuad({
				key: 'vignette',
				params0: [offset, darkness, 0, 0],
				wgslBody: `  let c = textureSample(baseColorTex, baseColorSampler, uv);
  let d = (uv - vec2f(0.5)) * p0.x;
  let v = clamp(1.0 - dot(d, d) * p0.y, 0.0, 1.0);
  return vec4f(c.rgb * v, c.a);`,
				glslBody: `  vec4 c = texture(u_baseColorTex, uv);
  vec2 d = (uv - vec2(0.5)) * p0.x;
  float v = clamp(1.0 - dot(d, d) * p0.y, 0.0, 1.0);
  fragColor = vec4(c.rgb * v, c.a);`,
			});
		},
	};
}

/** Brightness, contrast, saturation, and RGB tint color grading pass. */
export function colorGradePass(
	options: { readonly brightness?: number; readonly contrast?: number; readonly saturation?: number; readonly tint?: readonly [number, number, number] } = {},
): PostPass {
	const brightness = options.brightness ?? 0;
	const contrast = options.contrast ?? 1;
	const saturation = options.saturation ?? 1;
	const tint = options.tint ?? [1, 1, 1];
	return {
		name: 'colorGrade',
		enabled: true,
		execute(ctx) {
			ctx.drawQuad({
				key: 'colorGrade',
				params0: [brightness, contrast, saturation, 0],
				params1: [tint[0], tint[1], tint[2], 1],
				wgslBody: `  let c = textureSample(baseColorTex, baseColorSampler, uv);
  var rgb = (c.rgb + vec3f(p0.x) - vec3f(0.5)) * p0.y + vec3f(0.5);
  let lum = vec3f(dot(rgb, vec3f(0.2126, 0.7152, 0.0722)));
  rgb = max(mix(lum, rgb, p0.z) * p1.rgb, vec3f(0.0));
  return vec4f(rgb, c.a);`,
				glslBody: `  vec4 c = texture(u_baseColorTex, uv);
  vec3 rgb = (c.rgb + vec3(p0.x) - vec3(0.5)) * p0.y + vec3(0.5);
  vec3 lum = vec3(dot(rgb, vec3(0.2126, 0.7152, 0.0722)));
  rgb = max(mix(lum, rgb, p0.z) * p1.rgb, vec3(0.0));
  fragColor = vec4(rgb, c.a);`,
			});
		},
	};
}

/** Custom dual-backend fullscreen shader pass. */
export function shaderPass(spec: {
	readonly name?: string;
	readonly key: string;
	readonly wgslBody: string;
	readonly glslBody: string;
	readonly params?: readonly number[];
	readonly params0?: readonly [number, number, number, number];
	readonly params1?: readonly [number, number, number, number];
	readonly outputsSRGB?: boolean;
}): PostPass {
	return {
		name: spec.name ?? spec.key,
		enabled: true,
		...(spec.outputsSRGB !== undefined ? { outputsSRGB: spec.outputsSRGB } : {}),
		execute(ctx) {
			ctx.drawQuad(spec);
		},
	};
}
