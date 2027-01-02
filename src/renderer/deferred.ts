// Deferred lighting: what useDeferredLighting() installs. Opaque lit meshes are drawn into a G-buffer first, and each
// pixel is then lit once: those with the default PBR shading by one fullscreen draw. The other shading models have more
// to them than a G-buffer holds, so theirs keeps only their depth, normal and color, marked (MARK), and they are drawn
// again with their own shader, for what shows alone. On WebGPU the fullscreen draw writes a depth just behind theirs, so
// the depth test drops the rest; on WebGL 2, where that was much slower, their shader skips its light loop there.
// Where WebGL 2's canvas is antialiased, pixels at edges (gEdge) are left out of the fullscreen draw, and PBR meshes too
// are drawn again for those, so that edges are smoothed as in forward shading: only drawing the triangles tells how much
// of a pixel each covers. One draw first writes which pixels those are to a depth texture (MASK), so that a fragment
// that isn't needed costs one texture read.
//
// For the fullscreen draw, both shaders are the forward PBR shader, rewritten: the G-buffer's without its light loop (so
// it holds what doesn't depend on the lights one by one: ambient light, light maps, probes, reflections and glow), and
// the lighting's reading its surface back, so shadows, clusters, cookies, rect lights, fog and tone mapping are the same
// code as in forward shading.
//
// The G-buffer is one rgba32uint texel a pixel and a depth buffer, so it needs neither several color targets nor
// WebGL 2's float ones:
//   x: that light, as a shared exponent and 9 bits a channel    y: albedo (square roots, 8 bits each), metallic (8)
//   z: the shading normal (octahedral, 16 + 16)                 w: the surface normal (10 + 10), roughness (11), shadows (1)
import type { MaterialData } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend, PipelineTextureSlot } from '../hal/index.ts';
import { MATERIAL_TEXTURE_SLOT_COUNT, MATERIAL_UNIFORM_FLOATS } from '../shading/index.ts';
import { createMat4, invertMat4 } from '../math/index.ts';
import { setDeferredSupport, type PlanRewrite } from './index.ts';

/** WGSL that is also GLSL once `glsl()` has moved the types and GLSL_TYPES has named them. */
const PACK = `
fn gOct(n: vec3f, b: u32) -> u32 {
  let p: vec2f = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  let q: vec2f = mix(p, (1.0 - abs(p.yx)) * (step(vec2f(0.0), p) * 2.0 - 1.0), f32(n.z < 0.0));
  let c: vec2f = floor((q * 0.5 + 0.5) * f32((1u << b) - 1u) + 0.5);
  return u32(c.x) | (u32(c.y) << b);
}
fn gPack(h: vec3f, a: vec3f, N: vec3f, Ng: vec3f, m: f32, r: f32, s: u32) -> vec4u {
  let c: vec3f = clamp(h, vec3f(0.0), vec3f(65000.0));
  let e: f32 = clamp(floor(log2(max(max(c.r, c.g), max(c.b, 1e-6)) * 1.001)) + 16.0, 0.0, 31.0);
  let v: vec3f = floor(c * exp2(24.0 - e) + 0.5);
  let k: vec3f = floor(sqrt(clamp(a, vec3f(0.0), vec3f(1.0))) * 255.0 + 0.5);
  return vec4u(
    u32(v.r) | (u32(v.g) << 9u) | (u32(v.b) << 18u) | (u32(e) << 27u),
    u32(k.r) | (u32(k.g) << 8u) | (u32(k.b) << 16u) | (u32(m * 255.0 + 0.5) << 24u),
    gOct(N, 16u),
    gOct(Ng, 10u) | (u32(r * 2047.0 + 0.5) << 20u) | (s << 31u));
}`;
/** `x` of a surface that its own shader lights (no packed light has it). */
const MARK = '0xFFFFFFFFu';
const BITS = `
fn gBits(v: u32, at: u32, n: u32) -> f32 {
  return f32((v >> at) & ((1u << n) - 1u));
}
fn gDir(v: u32, b: u32) -> vec3f {
  let p: vec2f = vec2f(gBits(v, 0u, b), gBits(v, b, b)) / f32((1u << b) - 1u) * 2.0 - 1.0;
  let z: f32 = 1.0 - abs(p.x) - abs(p.y);
  return normalize(vec3f(p - (step(vec2f(0.0), p) * 2.0 - 1.0) * max(-z, 0.0), z));
}`;
const UNPACK = `${BITS}
fn gAt(uv: vec2f) -> vec3f {
  let h: vec4f = OBJ * vec4f(uv, NDCZ, 1.0);
  return h.xyz / h.w;
}
fn gStep(p: vec3f, n: vec3f, uv: vec2f) -> vec3f {
  let a: vec3f = gAt(uv);
  let v: vec3f = a - CAM;
  return a + v * (dot(p - a, n) / dot(v, n)) - p;
}`;
const GLSL_TYPES = '\n#define f32 float\n#define u32 uint\n#define vec2f vec2\n#define vec3f vec3\n#define vec4f vec4\n#define vec4u uvec4';
const glsl = (s: string): string => GLSL_TYPES + s.replace(/fn (\w+)(.*) -> (\w+)/g, '$3 $1$2').replace(/(?:let )?(\w+): (\w+)/g, '$2 $1');
/** Declarations go where every shader has its output (GLSL), or at the end (WGSL). */
const OUT = 'out vec4 fragColor;';

/** A lit shader's light loop, after the line that starts its sum. */
const LOOP = /(direct = vec3f?\(0\.0\);\n)([^]*?\n {2}\}\n)/;
const TEX: PipelineTextureSlot = { slot: MATERIAL_TEXTURE_SLOT_COUNT, glslName: 'gT' }, DEPTH: PipelineTextureSlot = { slot: MATERIAL_TEXTURE_SLOT_COUNT + 1, glslName: 'gZ' };
/** Antialiased canvases: 1 at edges, elsewhere gBack() of the depth. */
const MASK = MATERIAL_TEXTURE_SLOT_COUNT + 2;
const Z_GLSL = '\nuniform highp sampler2D gZ;', TEX_GLSL = `\nuniform highp usampler2D gT;${Z_GLSL}`;
/** A depth just behind `d`, past the rounding between two shaders' depths of one surface. */
const BACK = '\nfn gBack(d: f32) -> f32 { return d + (1.0 - d) * 1e-4 + 1e-6; }', BACK_REVERSED = '\nfn gBack(d: f32) -> f32 { return d * 0.9999 - 1e-7; }';

/**
 * Whether a pixel shows several surfaces: next to the background, a bend in depth, or another normal, color, metallic,
 * roughness or light (a marked one's is out of range). Finding too many only costs time. Two marked surfaces that meet
 * flush need none: both are drawn there. WebGL 2 only.
 */
const EDGE = `
vec3 gBytes(uint v, uint n) { return vec3(gBits(v, 0u, n), gBits(v, n, n), gBits(v, n * 2u, n)); }
vec3 gLight(uint v) { return gBytes(v, 9u) * exp2(gBits(v, 27u, 5u) - 24.0); }
bool gEdge(ivec2 at) {
  float d = texelFetch(gZ, at, 0).r;
  uvec4 t = texelFetch(gT, at, 0);
  vec2 bend = vec2(-2.0 * d);
  vec3 l = gLight(t.x);
  for (int i = 0; i < 4; i++) {
    ivec2 q = at + (i < 2 ? ivec2(i * 2 - 1, 0) : ivec2(0, i * 2 - 5));
    float z = texelFetch(gZ, q, 0).r;
    uvec4 u = texelFetch(gT, q, 0);
    if ((z == 1.0) != (d == 1.0)) return true;
    if (d == 1.0) continue;
    bend[i / 2] += z;
    if (dot(gDir(t.w, 10u), gDir(u.w, 10u)) < 0.95 || any(greaterThan(abs(gBytes(t.y, 8u) - gBytes(u.y, 8u)), vec3(32.0)))
      || any(greaterThan(abs(vec2(t.y >> 24, t.w >> 20) - vec2(u.y >> 24, u.w >> 20)), vec2(16.0, 128.0))) || any(greaterThan(abs(l - gLight(u.x)), 0.02 + 0.1 * l))) return true;
  }
  return max(abs(bend.x), abs(bend.y)) > 0.01 * (1.0 - d);
}`;
/** Draws MASK. */
const EDGES = {
	label: 'ather3d:gbufferEdges',
	wgsl: '',
	glslVertex: '#version 300 es\nlayout(location = 0) in vec3 a_pos;\nvoid main() { gl_Position = vec4(a_pos, 1.0); }',
	glslFragment: `#version 300 es
precision highp float;${TEX_GLSL}${glsl(BITS + BACK)}${EDGE}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  gl_FragDepth = gEdge(at) ? 1.0 : gBack(texelFetch(gZ, at, 0).r);
}`,
};

/** The G-buffer shader of a mesh its own shader lights: the forward one up to its shading model. */
const marked: PlanRewrite = {
	key: 'gm',
	geometry: true,
	code: (src, wgsl) => {
		const pack = `gPack(vec3${wgsl ? 'f' : ''}(0.0), albedo.rgb, N, Ng, 0.0, 0.0, 0u)`;
		// WebGPU's bind groups hold every texture the material has, so the shader has to name them all.
		const all = wgsl ? [...src.matchAll(/@group\([12]\) @binding\(\d+\) var (\w+): (texture|sampler)/g)].map((m) => `  _ = ${m[1]};\n`).join('') : '';
		const cut = src.replace(/((let|vec3) emissive = .*\n.*\n)[^]*$/, (_, head) => `${head}${all}  ${wgsl ? 'let' : 'uvec4'} g = ${pack};\n  ${wgsl ? 'return vec4u' : 'fragColor = uvec4'}(${MARK}, g.yzw);\n}`);
		return wgsl ? cut.replaceAll('lightData', 'noLights').replace('@location(0) vec4f {', '@location(0) vec4u {') + PACK : cut.replace(OUT, `out highp uvec4 fragColor;${glsl(PACK)}`);
	},
};

/**
 * WebGL 2: the forward shader of a mesh in the G-buffer, lighting only what isn't lit yet: of a marked mesh (`own`)
 * what shows, and pixels at the edges an antialiased canvas smooths (`aa`).
 */
const visible = (own: boolean, aa: boolean): PlanRewrite => ({
	key: `gv${+own}${+aa}`,
	textures: [aa ? { slot: MASK, glslName: 'gZ' } : DEPTH],
	code: (src) =>
		src
			// Differences between a quad's pixels (texture sizes, the cookies' gradients) need all of them, and some drivers
			// take them where they are used: the light loop is skipped where the whole quad is hidden, and discarding is last.
			.replace(LOOP, (_, a, loop) => `${a}  if (!gHide || fwidth(float(gHide)) > 0.0) {\n${loop}  }\n`)
			.replace(/\}\s*$/, (end) => (src.includes(OUT) ? `  if (gHide) discard;\n${end}` : end))
			.replace(OUT, OUT + Z_GLSL + (aa ? '' : BACK.replace(/fn (.*)\(d: f32\) -> f32/, 'float $1(float d)')))
			// Behind the surface that shows, by more than two shaders' rounding (gBack); nothing is behind an edge's 1.
			// An antialiased fragment's depth may be that of any place in its pixel, and a steep surface's differ more than that.
			.replace(/void main\(\) \{(?=[^]*gHide)/, `$&\n  float gz = texelFetch(gZ, ivec2(gl_FragCoord.xy), 0).r;\n  bool gHide = ${own ? aa ? 'gl_FragCoord.z - fwidth(gl_FragCoord.z) > gz' : 'gl_FragCoord.z > gBack(gz)' : 'gz < 1.0'};`),
});

/** The G-buffer shader: no light loop, and the surface packed in place of its color. `s`: whether it receives shadows. */
const geometry = (s: 0 | 1): PlanRewrite => ({
	key: `g${s}`,
	geometry: true,
	code: (src, wgsl) => {
		const pack = `gPack(hdr, albedo.rgb, N, Ng, metallic, roughness, ${s}u);`;
		const cut = src.replace(LOOP, '$1');
		return wgsl
			? // The light table goes unread, and the backend binds it to shaders that name it.
				cut.replaceAll('lightData', 'noLights').replace('@location(0) vec4f {', '@location(0) vec4u {').replace(/return vec4f\(srgbOut.*/, `return ${pack}`) + PACK
			: cut.replace(OUT, `out highp uvec4 fragColor;${glsl(PACK)}`).replace(/fragColor = vec4\(srgbOut.*/, `fragColor = ${pack}`);
	},
});
const meshes = [geometry(0), geometry(1)] as const;

/** The lighting shader: a fullscreen triangle, its surface read from the G-buffer, and its depth written to the pass's. */
const light = (aa: boolean, reverseZ: boolean): PlanRewrite => ({
	key: `gl${+aa}`,
	geometry: false,
	textures: [TEX, DEPTH, ...(aa ? [{ slot: MASK, glslName: 'gM' }] : [])],
	code: (src, wgsl) => {
		const f = wgsl ? 'f' : '';
		const P = wgsl ? 'in.worldPos' : 'v_worldPos', NG = wgsl ? 'in.normal' : 'v_normal', UV = wgsl ? 'in.uv' : 'v_uv';
		const helpers = (UNPACK + (wgsl ? (reverseZ ? BACK_REVERSED : BACK) : '')).replace('OBJ', wgsl ? 'obj.modelMatrix' : 'u_modelMatrix').replace('CAM', wgsl ? 'frame.cameraPos' : 'u_cameraPos').replace('NDCZ', wgsl ? 'gD' : 'gD * 2.0 - 1.0');
		const out = src
			.replace(/= (frame\.|u_)viewProj \* worldP;/, wgsl ? '= vec4f(in.pos, 1.0);' : '= vec4(a_pos, 1.0);')
			.replace(/(let|vec3) N = Ng;/, `$1 N = gDir(gA.z, 16u);\n  albedo = vec4${f}(gBits(gA.y, 0u, 8u), gBits(gA.y, 8u, 8u), gBits(gA.y, 16u, 8u), 255.0) / 255.0;\n  albedo = albedo * albedo;`)
			.replace(/\n {2}(let|vec3) V = /, '\n  metallic = gBits(gA.y, 24u, 8u) / 255.0;\n  roughness = gBits(gA.w, 20u, 11u) / 2047.0;$&')
			.replace('albedo.rgb * indirect', `vec3${f}(gBits(gA.x, 0u, 9u), gBits(gA.x, 9u, 9u), gBits(gA.x, 18u, 9u)) * exp2(gBits(gA.x, 27u, 5u) - 24.0)`)
			// Meshes that receive no shadows.
			.replace(/(fn|float) (shadowFactor|rectShadow)\([^{]*\{/g, '$&\n  if ((gA.w >> 31u) == 0u) { return 1.0; }')
			// Where neighboring pixels show other surfaces, their difference is no derivative: the surface's own plane is.
			.replace(wgsl ? /(dpd[xy])\(in\.worldPos\)/g : /dFd([xy])\(v_worldPos\)/g, (_, d: string) => `gStep(${P}, ${NG}, ${UV} + ${wgsl ? `${d}(${UV})` : d === 'x' ? 'gX' : 'gY'})`);
		if (!wgsl) {
			// The vertex shader is done.
			if (!src.includes(OUT)) return out;
			return out
				.replace(/in (vec3 v_(worldPos|normal);)/g, '$1')
				.replace(OUT, `${OUT}${TEX_GLSL}${aa ? Z_GLSL.replace('gZ', 'gM') : ''}\nhighp uvec4 gA;\nfloat gD;\nvec2 gX, gY;${glsl(helpers)}`)
				.replace('void main() {', `void main() {
  // Before discarding: a pixel's difference to a discarded one is undefined.
  gX = dFdx(v_uv);
  gY = dFdy(v_uv);
  ivec2 at = ivec2(gl_FragCoord.xy);
  gA = texelFetch(gT, at, 0);
  gD = gl_FragDepth = texelFetch(gZ, at, 0).r;
  if (gD == 1.0 || gA.x == ${MARK}${aa ? ' || texelFetch(gM, at, 0).r == 1.0' : ''}) discard;
  v_worldPos = gAt(v_uv);
  v_normal = gDir(gA.w, 10u);`);
		}
		// A marked pixel skips the light loop, not `lit`: what that samples needs all of a quad's pixels.
		const guarded = out.replace(LOOP, (_, a, loop) => `${a}  if (gA.x != ${MARK}) {\n${loop}  }\n`);
		return `${guarded.replace('@fragment\nfn fs_main(in: VSOut) -> @location(0) vec4f', 'fn lit(in: VSOut) -> vec4f')}
@group(1) @binding(${1 + TEX.slot * 2}) var gT: texture_2d<u32>;
@group(1) @binding(${2 + TEX.slot * 2}) var gTS: sampler;
@group(1) @binding(${1 + DEPTH.slot * 2}) var gZ: texture_2d<f32>;
@group(1) @binding(${2 + DEPTH.slot * 2}) var gZS: sampler;
var<private> gA: vec4u;
var<private> gD: f32;${helpers}
struct GOut { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 }
@fragment
fn fs_main(in: VSOut) -> GOut {
  _ = gTS;
  _ = gZS;
  let at = vec2i(in.clipPos.xy);
  let g = textureLoad(gT, at, 0);
  gA = g;
  gD = textureLoad(gZ, at, 0).r;
  if (gD == 0.0 || gD == 1.0) { discard; }
  var v = in;
  v.worldPos = gAt(in.uv);
  v.normal = gDir(gA.w, 10u);
  let c = lit(v);
  // Marked ones have no roughness, and only they. With VSM shadows, an Adreno phone missed MARK in x here.
  let own = g.w < 0x100000u;
  return GOut(select(c, vec4f(0.0), own), select(gD, gBack(gD), own));
}`;
	},
});
/** What the lighting draw is planned from: the G-buffer replaces its values. */
const SURFACE: MaterialData = { baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1, castsShadow: false };

interface GBuffer {
	/** By slot: TEX, DEPTH and, once an antialiased canvas was drawn, MASK. */
	readonly textures: ReadonlyArray<readonly [number, GPUTextureRef]>;
	/** Draws MASK. */
	readonly edges: GPUPipelineRef | undefined;
	readonly w: number;
	readonly h: number;
	readonly tri: GPUBufferRef;
	readonly idx: GPUBufferRef;
}
const buffers = new WeakMap<GraphicsBackend, GBuffer>();
const inverse = createMat4();

/** The backend's G-buffer, as big as the biggest view so far: smaller ones use its corner. */
function gbuffer(b: GraphicsBackend, w: number, h: number, aa: boolean): GBuffer {
	const old = buffers.get(b);
	if (old && old.w >= w && old.h >= h && (old.edges || !aa)) return old;
	old?.textures.forEach((t) => b.destroyTexture(t[1]));
	w = Math.max(w, old?.w ?? 0);
	h = Math.max(h, old?.h ?? 0);
	const target = (format: 'rgba32uint' | 'depth32float'): GPUTextureRef => b.createTexture({ label: `ather3d:gbuffer:${format}`, width: w, height: h, format, usage: 'render-target', magFilter: 'nearest', minFilter: 'nearest' });
	const edges = old?.edges ?? (aa ? b.createPipeline({ label: EDGES.label, shaderId: b.createShader(EDGES), cullMode: 'none', depthWrite: true, shadowPass: true, shadowMaterial: true, materialTextures: [TEX, DEPTH] }) : undefined);
	const g: GBuffer = {
		textures: [[TEX.slot, target('rgba32uint')], [DEPTH.slot, target('depth32float')], ...(edges ? [[MASK, target('depth32float')] as const] : [])],
		edges,
		w,
		h,
		// Its UVs are its clip-space positions.
		tri: old?.tri ?? b.createBuffer({ label: 'ather3d:gbufferTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0.5, 0, 0, 1, -1, -1, 3, -1, 0.5, 0, 0, 1, 3, -1, -1, 3, 0.5, 0, 0, 1, -1, 3]) }),
		idx: old?.idx ?? b.createBuffer({ label: 'ather3d:gbufferIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) }),
	};
	buffers.set(b, g);
	return g;
}

const LIT = ['pbr', 'lambert', 'phong', 'toon', 'physical', 'skin'];

/**
 * Enables deferred lighting: opaque and alpha-tested lit meshes are drawn into a G-buffer, and each pixel is then lit
 * once, however many surfaces were drawn over one another there. It pays off with many lights and overlapping meshes;
 * with few of either, forward shading is as fast. The picture is the same, with every light, shadow, fog and
 * tone-mapping option, `useClusteredLighting()`, render targets, WebXR views, reflection-probe captures and WebGL 2's
 * antialiased canvas. The default PBR shading is lit in one fullscreen draw; the other lit models, lines, points and
 * sprites, and materials with `fog: false` or `toneMapped: false`, are lit by their own shader where they show.
 * Blended materials are drawn forward after it, as every layer of them shows, and so are materials with `clipCaps` or
 * depth writes or tests off, raw custom shaders, and models without lights (unlit, matcap), which have nothing to defer.
 * `useDeferredLighting(false)` turns it off again. Until this is called, its code is left out of the bundle.
 */
export function useDeferredLighting(on = true): void {
	setDeferredSupport(on ? (b, reverseZ, pass, size) => {
		// Whether the canvas (or the headset's framebuffer) smooths edges.
		const gl = b.kind === 'webgl2';
		const aa = gl && !pass?.colorTexture && (!!pass?.framebuffer || !!(b as unknown as { _gl?: WebGL2RenderingContext | null })._gl?.getContextAttributes()?.antialias);
		const [x, y, w, h] = pass?.viewport ?? [0, 0, Math.max(1, size?.width ?? 1), Math.max(1, size?.height ?? 1)];
		let g: GBuffer;
		return {
			mesh(mat, shadows, topology) {
				const model = mat.shading ?? 'pbr';
				if (!LIT.includes(model) || mat.clipCaps || mat.stencil || mat.depthTest === false || mat.depthWrite === false) return undefined;
				const own = model !== 'pbr' || topology || mat.fog === false || mat.toneMapped === false;
				return [own ? marked : meshes[shadows ? 1 : 0], ...(aa || (own && gl) ? [visible(!!own, aa)] : own ? [undefined] : [])];
			},
			fill(draw) {
				g = gbuffer(b, x + w, y + h, aa);
				b.beginPass({ label: 'GBuffer', kind: 'main', clearColor: [0, 0, 0, 0], reverseZ, colorTexture: g.textures[0]![1], depthTexture: g.textures[1]![1], viewport: [x, y, w, h] });
				draw();
				b.endPass();
				if (aa) {
					b.beginPass({ label: 'GBufferEdges', kind: 'shadow', clearColor: [0, 0, 0, 0], depthTexture: g.textures[2]![1], viewport: [x, y, w, h] });
					b.bindPipeline(g.edges!);
					b.setMaterialUniforms(new Float32Array(MATERIAL_UNIFORM_FLOATS), ...Array.from({ length: MASK }, (_, i) => g.textures[i - TEX.slot]?.[1] ?? null));
					b.bindGeometry(g.tri, g.idx, 'uint16');
					b.drawIndexed(3);
					b.endPass();
				}
				return g.textures;
			},
			light(viewProj, bind) {
				bind(SURFACE, light(aa, reverseZ));
				invertMat4(inverse, viewProj);
				b.setObjectUniforms(inverse, inverse);
				b.bindGeometry(g.tri, g.idx, 'uint16');
				b.drawIndexed(3);
			},
		};
	} : undefined);
}
