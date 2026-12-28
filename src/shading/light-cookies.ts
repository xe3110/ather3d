// Light cookies: what useLightCookies() installs. Each lit shader's per-light color is tinted by the light's cookie,
// projected from a spot light over the square around its cone, across a directional light's direction, or all around a
// point light, so it works with or without a shadow map. Every cookie of the frame is a layer of one 2D texture array,
// so any number of them takes one texture unit. The GPU copies them there, whatever their format.
import type { TextureData } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend, TextureDescriptor } from '../hal/index.ts';
import { effects, FRAME_LAYOUT, type RenderEffect } from './index.ts';

const LIT = ['pbr', 'physical', 'skin', 'phong', 'lambert', 'toon'];
/** Most bytes the array takes: past it, its layers are halved. */
const MAX_BYTES = 2 ** 28;

/**
 * `cookie(li, p, dx, dy)`: light `li`'s cookie color at `p`, or 1. Its type carries its layer in the cookie array,
 * plus 1, in 1024ths (2 + 1/1024 for a spot light with the first). Pictures are upright as seen along the light's
 * direction, with up +Y (straight up or down, ±Z). A spot light's covers a field of view of twice the cone's angle,
 * as Three.js's; a directional light's repeats, `cone.x` copies to a unit; and a point light's is equirectangular
 * about its node's Y axis (its `direction`), its turn about that in `cone.x`.
 *
 * The texel gradients come from the pixel's world-space ones (taken once, outside the light loop, whose length may
 * differ from pixel to pixel): the same differences the GPU takes between neighbouring pixels. A picture's edges
 * blend with the opposite ones only where it goes on: repeated, and around a point light.
 */
function helper(wgsl: boolean): string {
	const W = (s: string, g: string) => (wgsl ? s : g);
	const v2 = W('vec2f', 'vec2'), v3 = W('vec3f', 'vec3'), fl = W('f32', 'float');
	const light = (k: number) => W(`lightTexel(li * 4u + ${k}u)`, `lightTexel(li * 4 + ${k})`);
	const decl = (t: string, n: string) => W(`let ${n}`, `${t} ${n}`);
	const args = (...a: Array<[string, string]>) => a.map(([t, n]) => W(`${n}: ${t === 'float' ? 'f32' : `${t}f`}`, `${t} ${n}`)).join(', ');
	return `${W('@group(2) @binding(6) var cookies: texture_2d_array<f32>;\n@group(2) @binding(7) var cookieS: sampler;\nfn ', 'uniform highp sampler2DArray u_lut1;\nvec2 ')}cookieUV(${args(['float', 't'], ['float', 'c'], ['vec3', 'q'])})${W(' -> vec2f', '')} {
  if (t < 0.5) { return ${v2}(q.x, -q.y) * c + 0.5; }
  if (t < 1.5) { return ${v2}(${W('atan2', 'atan')}(q.y, q.x + 1e-9) * 0.15915494 + c, acos(clamp(q.z / max(length(q), 1e-6), -1.0, 1.0)) * 0.31830989); }
  return ${v2}(q.x, -q.y) * (0.5 * c / sqrt(1.0 - c * c) / max(q.z, 1e-6)) + 0.5;
}
${W('fn cookie(li: u32, ', 'vec3 cookie(int li, ')}${args(['vec3', 'p'], ['vec3', 'dx'], ['vec3', 'dy'])})${W(' -> vec3f', '')} {
  ${decl('vec4', 'a')} = ${light(0)};
  ${decl('float', 'k')} = round(fract(a.w) * 1024.0);
  if (k < 0.5) { return ${v3}(1.0); }
  ${decl('vec3', 'F')} = ${light(1)}.xyz;
  ${decl('float', 'c')} = ${light(3)}.x;
  ${decl('vec3', 'X')} = normalize(cross(F, ${W('select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, sign(F.y)), abs(F.y) > 0.9999)', 'abs(F.y) > 0.9999 ? vec3(0.0, 0.0, sign(F.y)) : vec3(0.0, 1.0, 0.0)')}));
  ${decl('mat3', 'm')} = transpose(${W('mat3x3f', 'mat3')}(X, cross(X, F), F));
  ${decl('vec3', 'q')} = m * (p - a.xyz);
  ${W('var uv', 'vec2 uv')} = cookieUV(a.w, c, q);
  ${W('var gx', 'vec2 gx')} = cookieUV(a.w, c, q + m * dx) - uv;
  ${W('var gy', 'vec2 gy')} = cookieUV(a.w, c, q + m * dy) - uv;
  ${decl('float', 'n')} = 0.5 / ${fl}(${W('textureDimensions(cookies)', 'textureSize(u_lut1, 0)')}.x);
  ${decl('float', 'e')} = clamp(max(length(gx), length(gy)), n, 0.5);
  if (a.w > 1.5) {
    if (q.z <= 0.0 || ${W('any(abs(uv - 0.5) > vec2f(0.5))', 'any(greaterThan(abs(uv - 0.5), vec2(0.5)))')}) { return ${v3}(1.0); }
    uv = clamp(uv, ${v2}(e), ${v2}(1.0 - e));
  } else if (a.w > 0.5) {
    gx.x = gx.x - round(gx.x);
    gy.x = gy.x - round(gy.x);
    uv.y = clamp(uv.y, n, 1.0 - n);
  }
  return ${W('textureSampleGrad(cookies, cookieS, uv, i32(k) - 1, gx, gy)', 'textureGrad(u_lut1, vec3(uv, k - 1.0), gx, gy)')}.rgb;
}`;
}

/**
 * Draws a texture's level `k.y` over a square target of 1 / `k.x` texels, from the texels' centers in; `k.z` 1: the
 * mean of the texels under each one drawn.
 */
const copy = (wgsl: boolean): string => {
	const W = (s: string, g: string) => (wgsl ? s : g);
	return `
  ${W('let', 'vec2')} h = 0.5 / ${W('vec2f(textureDimensions(src))', 'vec2(textureSize(u_shadowMap, 0))')};
  ${W('var s = vec4f(0.0)', 'vec4 s = vec4(0.0)')};
  for (${W('var', 'int')} i = 0; i < 16; i++) {
    ${W('let o = vec2f(f32(i % 4), f32(i / 4))', 'vec2 o = vec2(i % 4, i / 4)')} * 0.25 - 0.375;
    s += ${W('textureSampleLevel(src, smp, ', 'textureLod(u_shadowMap, ')}clamp((${W('fc.xy', 'gl_FragCoord.xy')} + o * k.z) * k.x, h, 1.0 - h), k.y) / 16.0;
  }
`;
};
const copyShader = () => ({
	label: 'ather3d:cookieCopy',
	wgsl: `@group(0) @binding(0) var<uniform> frame: array<vec4f, ${FRAME_LAYOUT.shadowParams / 4 + 1}>;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(2) @binding(0) var<uniform> m: mat4x4f;
@vertex
fn vs_shadow(@location(0) p: vec3f) -> @builtin(position) vec4f { return m * vec4f(p, 1.0); }
@fragment
fn fs_shadow(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let k = frame[${FRAME_LAYOUT.shadowParams / 4}];${copy(true)}  return s;
}`,
	glslVertex: '#version 300 es\nlayout(location = 0) in vec3 a_pos;\nvoid main() { gl_Position = vec4(a_pos, 1.0); }',
	glslFragment: `#version 300 es
precision highp float;
uniform vec4 u_shadowParams;
uniform highp sampler2D u_shadowMap;
out vec4 fragColor;
void main() {
  vec4 k = u_shadowParams;${copy(false)}  fragColor = s;
}`,
});

/** A backend's cookies. */
interface Cookies {
	readonly pipeline: GPUPipelineRef;
	readonly tri: GPUBufferRef;
	readonly idx: GPUBufferRef;
	/** The array, then two textures half its size, which its smaller levels are made through. */
	textures: GPUTextureRef[];
	/** By layer: the cookie, and what the layer was last copied from. */
	maps: TextureData[];
	from: unknown[];
	recoveries: number;
}
const made = new WeakMap<GraphicsBackend, Cookies>();
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
let on = false;
let warned = false;

/** Brings the array up to date with `maps`. */
function update(b: GraphicsBackend, maps: TextureData[], texture: (t: TextureData) => GPUTextureRef | undefined): void {
	let s = made.get(b);
	if (!s) {
		s = {
			pipeline: b.createPipeline({ label: 'ather3d:cookieCopy', shaderId: b.createShader(copyShader()), cullMode: 'none', depthWrite: false, depthTest: false, shadowPass: true, colorTarget: 'rgba8unorm-srgb' }),
			tri: b.createBuffer({ label: 'ather3d:cookieTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) }),
			idx: b.createBuffer({ label: 'ather3d:cookieIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) }),
			textures: [],
			maps: [],
			from: [],
			recoveries: 0,
		};
		made.set(b, s);
	}
	// Layers as big as the biggest cookie, in a power of two.
	let n = Math.min(2 ** Math.ceil(Math.log2(Math.max(16, ...maps.map((t) => Math.max(t.width, t.height))))), b.maxTextureSize ?? 2048);
	while (n > 16 && maps.length * n * n * (16 / 3) > MAX_BYTES) n /= 2;
	const levels = Math.log2(n) + 1;
	if (s.textures[0]?.descriptor.width !== n || maps.some((t) => !s.maps.includes(t))) {
		for (const t of s.textures) b.destroyTexture(t);
		const base = { format: 'rgba8unorm-srgb', usage: 'render-target' } as const;
		const half = { ...base, label: 'ather3d:cookieLevels', width: n / 2, height: n / 2, mipLevelCount: levels - 1, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' } as const;
		s.textures = [b.createTexture({ ...base, label: 'ather3d:cookies', width: n, height: n, layers: maps.length, mipLevelCount: levels, wrapS: 'repeat', wrapT: 'repeat', anisotropy: 8 }), b.createTexture(half), b.createTexture(half)];
		s.maps = maps;
		s.from = [];
	}
	// A lost device's textures come back empty.
	if (s.recoveries !== b.recoveryCount) (s.recoveries = b.recoveryCount), (s.from = []);
	const [array, ...halves] = s.textures as [GPUTextureRef, GPUTextureRef, GPUTextureRef];
	const fu = new Float32Array(FRAME_LAYOUT.size);
	const draw = (from: GPUTextureRef, level: number, mean: number, to: GPUTextureRef, colorMip: number, colorFace?: number): void => {
		fu.set([1 / (to.descriptor.width >> colorMip), level, mean], FRAME_LAYOUT.shadowParams);
		b.setFrameUniforms(fu, from);
		b.beginPass({ label: 'CookiePass', kind: 'shadow', clearColor: [0, 0, 0, 0], colorTexture: to, colorMip, ...(colorFace !== undefined ? { colorFace } : {}) });
		b.bindPipeline(s.pipeline);
		b.setObjectUniforms(identity, identity);
		b.bindGeometry(s.tri, s.idx, 'uint16');
		b.drawIndexed(3);
		b.endPass();
	};
	const live = (b as unknown as { readonly _textures?: ReadonlyMap<number, TextureDescriptor> })._textures;
	s.maps.forEach((t, k) => {
		const src = maps.includes(t) && texture(t);
		if (!src) return;
		// A new upload has a new descriptor; what is drawn into (videos, render targets) may change every frame.
		const now = live?.get(src.id) ?? src;
		if (s.from[k] === now && src.descriptor.usage !== 'render-target') return;
		s.from[k] = now;
		draw(src, 0, +(Math.max(t.width, t.height) > n), array, 0, k);
		for (let l = 1; l < levels; l++) {
			const from = l > 1 ? halves[l & 1]! : src;
			draw(from, Math.max(l - 2, 0), +(l < 2), array, l, k);
			if (l < levels - 1) draw(from, Math.max(l - 2, 0), +(l < 2), halves[(l + 1) & 1]!, l - 1);
		}
	});
	b.setLookupTexture(array, 1);
}

const cookieEffect: RenderEffect = {
	cookies: true,
	post(src, wgsl, graph) {
		const at = wgsl ? 'let lightColor = lightTexel(li * 4u + 2u).rgb;' : 'vec3 lightColor = lightTexel(li * 4 + 2).rgb;';
		if (!graph.cookies || !src.includes(at)) return src;
		const p = wgsl ? 'in.worldPos' : 'v_worldPos';
		let body = src.replace(at, `${at.slice(0, -1)} * cookie(li, ${p}, cookieDx, cookieDy);`);
		const dx = wgsl ? `\n  let cookieDx = dpdx(${p});\n  let cookieDy = dpdy(${p});` : `\n  vec3 cookieDx = dFdx(${p});\n  vec3 cookieDy = dFdy(${p});`;
		if (wgsl) return `${body.replace(/fn fs_main\(.*\) -> @location\(0\) vec4f \{/, (m) => m + dx)}\n${helper(true)}`;
		const main = body.lastIndexOf('void main() {');
		body = `${body.slice(0, main + 13)}${dx}${body.slice(main + 13)}`;
		return `${body.slice(0, main)}${helper(false)}\n${body.slice(main)}`;
	},
	frame(_fu, _scene, _settings, lights) {
		const b = lights.backend, table = lights.table;
		const maps: TextureData[] = [], slots: Array<readonly [number, TextureData]> = [];
		for (let i = 0; i < lights.lightCount; i++) {
			const t = lights.lights[i]!.light.map?.value;
			if (t?.cube && !warned) (warned = true), console.warn('ather3d: a light map must be a 2D texture; drawing that light without it');
			if (!t || t.cube || !lights.texture(t)) continue;
			if (!maps.includes(t) && maps.length < Math.min(b.maxTextureLayers ?? 256, 1023)) maps.push(t);
			if (maps.includes(t)) slots.push([i, t]);
		}
		on = maps.length > 0;
		if (!on) return;
		update(b, maps, lights.texture);
		const layers = made.get(b)!.maps;
		for (const [i, t] of slots) {
			const { node, light } = lights.lights[i]!, o = i * 16, m = node.worldMatrix;
			table[o + 3]! += (layers.indexOf(t) + 1) / 1024;
			if (light.kind === 'directional-light') table[o + 12] = 0.5 / (light.mapExtent ?? light.shadow?.extent ?? 12);
			if (light.kind !== 'point-light') continue;
			// Its node's Y axis, and how far its X axis is turned about it from the shader's.
			const l = Math.hypot(m[4]!, m[5]!, m[6]!) || 1;
			table.set([m[4]! / l, m[5]! / l, m[6]! / l], o + 4);
			const [x, y, z] = table.subarray(o + 4, o + 7) as unknown as [number, number, number];
			const up = Math.abs(y) > 0.9999 ? Math.sign(y) : 0;
			// cross(F, up), then cross(that, F).
			const X = up ? [y * up, -x * up, 0] : [-z, 0, x], Y = [X[1]! * z - X[2]! * y, X[2]! * x - X[0]! * z, X[0]! * y - X[1]! * x];
			const dot = (v: number[]): number => v[0]! * m[0]! + v[1]! * m[1]! + v[2]! * m[2]!;
			table[o + 12] = 0.5 - Math.atan2(dot(Y), dot(X)) / (2 * Math.PI);
		}
	},
	draw(mat, caster) {
		return !caster && on && LIT.includes(mat.shading ?? 'pbr') ? ['k', { cookies: 1 }, 2] : null;
	},
};

/**
 * Enables light cookies, the pictures that spot, directional and point lights project (`map`), with or without
 * shadows: any number of them, of any 2D texture (compressed ones, videos and render targets too), as layers of one
 * texture array, so they take one texture unit. Its layers are as big as the biggest cookie (smaller when they would
 * take over 256 MB). Until this is called, lights draw without them (with one console warning) and their code is left
 * out of the bundle.
 */
export function useLightCookies(): void {
	if (!effects.includes(cookieEffect)) effects.push(cookieEffect);
}
