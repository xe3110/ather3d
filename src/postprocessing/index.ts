import type { SceneGraph, SceneNode, ToneMapping } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import { createMat4, type Mat4 } from '../math/index.ts';
import { createRenderTarget, renderToTarget, type FrameStats, type Renderer, type RenderTarget } from '../renderer/index.ts';
import { FRAME_LAYOUT, MATERIAL_UNIFORM_FLOATS, SRGB_OUT_GLSL, SRGB_OUT_WGSL, toneMapFunction } from '../shading/index.ts';
import { declarations, nameOf } from './dual.ts';
import { toWGSL } from '../shading/dual.ts';

export { drawDepthQuad } from './view.ts';
export { lensFlarePass, type LensFlarePass } from './lens-flare.ts';
export { volumetricPass, type VolumetricPass } from './volumetric.ts';
export { depthOfFieldPass, type DepthOfFieldPass } from './dof.ts';
export { motionBlurPass } from './motion-blur.ts';
export { outlinePass, type OutlinePass } from './outline.ts';
export { smaaPass } from './smaa.ts';
export { ssaoPass } from './ssao.ts';
export { ssrPass } from './ssr.ts';
export { taaPass } from './taa.ts';

// Passes draw a full-screen triangle through the backends' off-screen pass (the one shadow and blur passes use:
// entry points vs_shadow / fs_shadow, no depth buffer), so the post-processor adds nothing to the backends. Their
// parameters are the vec4 array the backends upload after the material's named floats (GLSL `u_uvTransforms`):
// `params[0]` to `params[3]` from `params` (`p0`, `p1` for short), `params[4]` the texel size `[1 / width, 1 / height, width, height]`,
// and `params[5]` to `[11]` the camera, for the passes that read depth (./view.ts, which fills them in).
const PARAMS = MATERIAL_UNIFORM_FLOATS;
/** @internal The vec4s of `params`. */
export const POST_PARAMS = 12;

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
	/** The scene's depth. */
	readonly depth: GPUTextureRef;
	/** Frames drawn since the start, or since the scratch textures were last made anew. */
	readonly frame: number;
	readonly renderer: Renderer;
	readonly scene: SceneGraph;
	readonly camera: SceneNode;
	/** Helper that draws a fullscreen pass using a cached shader/pipeline. */
	drawQuad(spec: FullscreenQuadSpec): void;
	/**
	 * A scratch texture of `scale` times the screen's size, in `format`, by name: passes that ask for the same name
	 * share it. Another `format` than the passes' own (`'rgba16float'`) needs `backend.floatRenderTargets`. It keeps its picture from frame to frame, until the size changes or a pass is removed.
	 */
	texture(name: string, scale?: number, format?: PostPassContext['format']): GPUTextureRef;
	/** Runs `fn` after the frame's last pass. */
	atEnd(fn: () => void): void;
	/** @internal The camera's projection, without what a pass's `adjust` added. */
	readonly projection: Mat4;
	/** @internal The processor, to keep a pass's shared state by. */
	readonly owner: object;
	/** @internal */
	readonly pipelines: Map<string, GPUPipelineRef>;
}

export interface FullscreenQuadSpec {
	readonly key: string;
	/**
	 * The shader for both backends: `vec4 run(vec2 uv) { ... }`, and any functions before it, in the GLSL that WGSL
	 * shares. It reads the textures with `tex0(uv)`, `tex1(uv)`, ... (and the scene's depth with `drawDepthQuad()`). Each
	 * declaration is one variable (`vec3 c = ...;`), `if` and `for` take braces, and there is no `? :`, no assigning to
	 * swizzles or parameters, and no mixing vectors and numbers in `min`, `max` and `clamp`.
	 */
	readonly code?: string;
	/** Or a function body for each: `uv`, `texel`, `p0` and `p1` are set, and textures are `baseColorTex` and `mrTex`. */
	readonly wgslBody?: string;
	readonly glslBody?: string;
	readonly wgslHelpers?: string;
	readonly glslHelpers?: string;
	/** The textures `code` reads (default: `input`). It must read every one. */
	readonly inputs?: readonly GPUTextureRef[];
	/** @internal Further textures, which the helpers declare, and `params` from 5 on. */
	readonly bound?: readonly GPUTextureRef[];
	/** @internal */
	readonly view?: ArrayLike<number>;
	/** @internal The scene's lights: code that declares the frame block and the shadow map, and what they hold. */
	readonly lit?: { readonly wgsl: string; readonly glsl: string; readonly frame: Float32Array; readonly shadowMap: GPUTextureRef };
	/** Bodies' textures: slot 0 (`baseColorTex` / `u_baseColorTex`, default `input`) and slot 1 (`mrTex` / `u_mrTex`). */
	readonly input0?: GPUTextureRef;
	readonly input1?: GPUTextureRef;
	/** Override output target (`undefined` uses `ctx.output`; `null` draws to screen). */
	readonly output?: GPUTextureRef | null;
	/** Up to 16 numbers, read as 4 `vec4`s: `params[i]` (WGSL bodies: `mat.params[i]`), i from 0 to 3. */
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
	/** Changes the scene's projection for frame `frame`, before it is drawn. */
	adjust?(projection: Mat4, frame: number, width: number, height: number): void;
	execute(ctx: PostPassContext): void;
	resize?(width: number, height: number, format: 'rgba8unorm-srgb' | 'rgba16float', backend: GraphicsBackend): void;
	dispose?(backend: GraphicsBackend): void;
}

/** A quad's shader in one language. A body is what `run()` holds in WGSL, and `main()` in GLSL. */
function shaderOf(spec: FullscreenQuadSpec, n: number, wgsl: boolean, toScreen: boolean): string {
	const { code } = spec;
	const decls = declarations(wgsl, n, PARAMS, POST_PARAMS);
	if (wgsl)
		return `${spec.lit?.wgsl ?? '@group(0) @binding(0) var<uniform> frame: vec4f;'}
@group(2) @binding(0) var<uniform> obj: vec4f;
${decls}struct VSOut { @builtin(position) clipPos: vec4f, @location(0) uv: vec2f }
@vertex
fn ${toScreen ? 'vs_main' : 'vs_shadow'}(@location(0) pos: vec3f) -> VSOut {
  let keep = (frame${spec.lit ? '.cameraPos' : ''}.x + obj.x + mat.params[0].x) * 1e-30;
  return VSOut(vec4f(pos.xy + vec2f(keep), 0.0, 1.0), vec2f(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5));
}
${spec.wgslHelpers ?? ''}
${code ? toWGSL(code) : `fn run(uv: vec2f) -> vec4f {
  let texel = mat.params[4].xy;
  let p0 = mat.params[0];
  let p1 = mat.params[1];
${spec.wgslBody}
}`}
@fragment
fn ${toScreen ? 'fs_main' : 'fs_shadow'}(in: VSOut) -> @location(0) vec4f {
  return run(in.uv);
}`;
	return `#version 300 es
${decls}in vec2 v_uv;
${spec.lit?.glsl ?? ''}${spec.glslHelpers ?? ''}
${code ?? ''}
void main() {
${code ? '  fragColor = run(v_uv);' : `  vec2 uv = v_uv;
  vec2 texel = params[4].xy;
  vec4 p0 = params[0];
  vec4 p1 = params[1];
${spec.glslBody}`}
}`;
}

const VERTEX_GLSL = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos.xy, 0.0, 1.0);
  v_uv = a_pos.xy * 0.5 + 0.5;
}`;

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
	private _vb: GPUBufferRef;
	private _ib: GPUBufferRef;
	private readonly _pipelines = new Map<string, GPUPipelineRef>();
	private readonly _frameUniforms = new Float32Array(FRAME_LAYOUT.size);
	private readonly _matUniforms = new Float32Array(PARAMS + POST_PARAMS * 4);
	private readonly _textures = new Map<string, GPUTextureRef>();
	private _frame = 0;
	private readonly _projection = createMat4();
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
		this._clearTextures();
		return true;
	}

	private _texture(name: string, scale = 1, format = this.format): GPUTextureRef {
		let t = this._textures.get(name);
		if (!t)
			this._textures.set(
				name,
				(t = this.renderer.backend.createTexture({
					label: `ather3d:post:${name}`,
					width: Math.ceil(this._width * scale),
					height: Math.ceil(this._height * scale),
					format,
					usage: 'render-target',
					magFilter: 'linear',
					minFilter: 'linear',
					wrapS: 'clamp-to-edge',
					wrapT: 'clamp-to-edge',
				})),
			);
		return t;
	}

	/** Frees the passes' scratch textures, which are made again as passes ask for them. */
	private _clearTextures(): void {
		for (const t of this._textures.values()) this.renderer.backend.destroyTexture(t);
		this._textures.clear();
		this._frame = 0;
	}

	resize(width: number, height: number): void {
		const nw = Math.max(1, Math.floor(width));
		const nh = Math.max(1, Math.floor(height));
		if (nw === this._width && nh === this._height) return;
		this._width = nw;
		this._height = nh;
		this._sceneTarget?.resize(nw, nh);
		const b = this.renderer.backend;
		this._clearTextures();
		for (const p of this._passes) p.resize?.(nw, nh, this.format, b);
	}

	private _drawQuad(spec: FullscreenQuadSpec, input: GPUTextureRef, defaultOutput: GPUTextureRef | null): void {
		const b = this.renderer.backend;
		const inputs = spec.inputs ?? [spec.input0 ?? input, ...(spec.input1 ? [spec.input1] : [])];
		const n = inputs.length, textures = [...inputs, ...(spec.bound ?? [])];
		const out = spec.output === undefined ? defaultOutput : spec.output;
		const toScreen = out === null;
		const format = out?.descriptor.format as PostPassContext['format'];
		const key = `${spec.key}|${format}|${n}`;
		let pipe = this._pipelines.get(key);
		if (!pipe)
			this._pipelines.set(
				key,
				(pipe = b.createPipeline({
					label: `PostPipe:${key}`,
					shaderId: b.createShader({ label: `Post:${key}`, wgsl: shaderOf(spec, n, true, toScreen), glslVertex: VERTEX_GLSL, glslFragment: shaderOf(spec, n, false, toScreen) }),
					cullMode: 'none',
					depthWrite: false,
					depthTest: false,
					shadowPass: !toScreen,
					shadowMaterial: !toScreen,
					receiveShadows: !!spec.lit,
					materialTextures: textures.map((_, slot) => ({ slot, glslName: nameOf(false, slot) })),
					...(toScreen ? {} : { colorTarget: format }),
				})),
			);
		const mu = this._matUniforms;
		mu.fill(0, PARAMS);
		mu.set((spec.params ?? []).slice(0, 16), PARAMS);
		if (spec.params0) mu.set(spec.params0, PARAMS);
		if (spec.params1) mu.set(spec.params1, PARAMS + 4);
		mu.set([1 / this._width, 1 / this._height, this._width, this._height], PARAMS + 16);
		if (spec.view) mu.set(spec.view, PARAMS + 20);
		b.setFrameUniforms(spec.lit?.frame ?? this._frameUniforms, spec.lit?.shadowMap);
		b.beginPass({
			label: `Post:${spec.key}`,
			kind: toScreen ? 'main' : 'shadow',
			clearColor: [0, 0, 0, 1],
			...(toScreen ? {} : { colorTexture: out }),
		});
		b.bindPipeline(pipe);
		b.setObjectUniforms(IDENTITY, IDENTITY);
		b.setMaterialUniforms(mu, ...textures);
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
		const active = this._passes.filter((p) => p.enabled);
		// Linear until a pass encodes for the screen: if none does, one more tone-maps and encodes, or, without float targets, only encodes.
		if (!active.some((p) => p.outputsSRGB)) active.push(this.hdr ? toneMapPass(this) : gammaPass());
		const { renderer, _width: width, _height: height, _frame: frame } = this;
		const stats = renderToTarget(renderer, scene, cameraNode, this._sceneTarget, aspect, {
			flipY: false,
			adjust: (P) => {
				this._projection.set(P);
				for (const p of active) p.adjust?.(P, frame, width, height);
			},
		});
		const ends: (() => void)[] = [];
		const context = (input: GPUTextureRef, output: GPUTextureRef | null): PostPassContext => ({
			backend: renderer.backend,
			width,
			height,
			format: this.format,
			input,
			output,
			depth: this._sceneTarget!.depthTexture!,
			frame,
			renderer,
			scene,
			camera: cameraNode,
			projection: this._projection,
			owner: this,
			pipelines: this._pipelines,
			drawQuad: (spec) => this._drawQuad(spec, input, output),
			texture: (name, scale, format) => this._texture(name, scale, format),
			atEnd: (fn) => ends.push(fn),
		});

		let input = this._sceneTarget.gpuTexture;
		active.forEach((pass, i) => {
			const output = i === active.length - 1 ? null : this._texture(`ping${i & 1}`);
			pass.execute(context(input, output));
			if (output) input = output;
		});
		for (const fn of ends) fn();
		this._frame++;

		return stats;
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		const b = this.renderer.backend;
		for (const p of this._passes) p.dispose?.(b);
		this._passes.length = 0;
		this._clearTextures();
		this._sceneTarget?.dispose();
		this._sceneTarget = null;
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
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  return vec4(srgbOut(c.rgb), c.a);
}`,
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
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  return vec4(srgbOut(acesToneMap(c.rgb * params[0].x)), c.a);
}`,
			});
		},
	};
}

const BLOOM_BLUR = `vec4 run(vec2 uv) {
  vec3 sum = vec3(0.0);
  float all = 0.0;
  for (int i = -4; i <= 4; i++) {
    float k = exp(-float(i * i) * 0.125);
    sum += tex0(uv + params[0].xy * params[4].xy * float(i)).rgb * k;
    all += k;
  }
  return vec4(sum / all, 1.0);
}`;
/** Halves the input with 4 bilinear taps (16 texels); with `params[0].y` 1, keeps only light above the threshold `params[0].z`. */
const BLOOM_DOWN = `vec4 run(vec2 uv) {
  vec2 d = params[0].x * params[4].xy;
  vec2 e = vec2(d.x, -d.y);
  vec3 c = (tex0(uv - d).rgb + tex0(uv + e).rgb + tex0(uv - e).rgb + tex0(uv + d).rgb) * 0.25;
  if (params[0].y > 0.5) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= max(l - params[0].z, 0.0) / max(l, 0.0001);
  }
  return vec4(c, 1.0);
}`;
/** The bloom's levels: level `i` is 2^(i+1) times smaller than the screen. */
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
	return {
		name: 'bloom',
		enabled: true,
		execute(ctx) {
			const level = (name: string) => Array.from({ length: BLOOM_LEVELS }, (_, i) => ctx.texture(`bloom${name}${i}`, 0.5 ** (i + 1)));
			const a = level('A'), b = level('B');
			// Offsets are in screen texels (the shaders' `texel`): level i's texels are 2^(i+1) of them.
			for (let i = 0; i < BLOOM_LEVELS; i++) {
				ctx.drawQuad({ key: 'bloom:down', input0: i ? a[i - 1]! : ctx.input, output: a[i]!, params0: [2 ** i, i ? 0 : 1, threshold, 0], code: BLOOM_DOWN });
			}
			for (let i = 0; i < BLOOM_LEVELS; i++) {
				const step = radius * 2 ** (i + 1);
				ctx.drawQuad({ key: 'bloom:blur', input0: a[i]!, output: b[i]!, params0: [step, 0, 0, 0], code: BLOOM_BLUR });
				ctx.drawQuad({ key: 'bloom:blur', input0: b[i]!, output: a[i]!, params0: [0, step, 0, 0], code: BLOOM_BLUR });
			}
			// Smallest first: each level plus everything below it, upsampled.
			let acc = a[BLOOM_LEVELS - 1]!;
			for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
				ctx.drawQuad({
					key: 'bloom:add',
					inputs: [a[i]!, acc],
					output: b[i]!,
					code: 'vec4 run(vec2 uv) {\n  return vec4(tex0(uv).rgb + tex1(uv).rgb, 1.0);\n}',
				});
				acc = b[i]!;
			}
			// Onto the image, averaged over the levels.
			ctx.drawQuad({
				key: 'bloom:composite',
				inputs: [ctx.input, acc],
				params: [strength / BLOOM_LEVELS],
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  return vec4(c.rgb + tex1(uv).rgb * params[0].x, c.a);
}`,
			});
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
				code: `vec4 run(vec2 uv) {
  vec3 luma = vec3(0.299, 0.587, 0.114);
  vec3 rgbNW = tex0(uv + vec2(-1.0, -1.0) * params[4].xy).rgb;
  vec3 rgbNE = tex0(uv + vec2(1.0, -1.0) * params[4].xy).rgb;
  vec3 rgbSW = tex0(uv + vec2(-1.0, 1.0) * params[4].xy).rgb;
  vec3 rgbSE = tex0(uv + vec2(1.0, 1.0) * params[4].xy).rgb;
  vec4 cM = tex0(uv);
  float lNW = dot(rgbNW, luma);
  float lNE = dot(rgbNE, luma);
  float lSW = dot(rgbSW, luma);
  float lSE = dot(rgbSE, luma);
  float lM = dot(cM.rgb, luma);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * params[4].xy;
  vec3 rgbA = 0.5 * (tex0(uv + dir * (1.0 / 3.0 - 0.5)).rgb + tex0(uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (tex0(uv + dir * -0.5).rgb + tex0(uv + dir * 0.5).rgb);
  float lB = dot(rgbB, luma);
  if (lB < lMin || lB > lMax) { rgbB = rgbA; }
  return vec4(rgbB, cM.a);
}`,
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
				params: [offset, darkness],
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  vec2 d = (uv - 0.5) * params[0].x;
  return vec4(c.rgb * clamp(1.0 - dot(d, d) * params[0].y, 0.0, 1.0), c.a);
}`,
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
				params: [brightness, contrast, saturation, 0, ...tint],
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  vec3 k = (c.rgb + params[0].x - 0.5) * params[0].y + 0.5;
  k = mix(vec3(dot(k, vec3(0.2126, 0.7152, 0.0722))), k, params[0].z) * params[1].rgb;
  return vec4(max(k, vec3(0.0)), c.a);
}`,
			});
		},
	};
}

/** Your own fullscreen pass: one shader in `code` for both backends, or a body for each (see `FullscreenQuadSpec`). */
export function shaderPass(spec: {
	readonly name?: string;
	readonly key: string;
	readonly code?: string;
	readonly wgslBody?: string;
	readonly glslBody?: string;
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
