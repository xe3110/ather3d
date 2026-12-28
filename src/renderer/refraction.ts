// Screen-space refraction: what useRefraction() loads and installs. It imports only types: a module shared with the
// renderer would move into the code an app loads up front, so useRefraction() hands over what this needs. The scene without its transmissive meshes is drawn into a
// linear texture first, with blurred mip levels under it for rough glass. The transmissive meshes are then drawn over
// the frame, their physical shader rewritten to look that texture up where each refracted ray leaves the volume.
import type { CameraAttachment, MaterialData, MeshAttachment, SceneGraph, SceneNode } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import type { AABB, Mat4 } from '../math/index.ts';
import type { FrameStats, PlanRewrite, RefractionSupport, Renderer, See } from './index.ts';

const OUT = 'out vec4 fragColor;';

/** `inner`: for glass seen through other glass, which hides what it covers and keeps the background's alpha of 0. */
const rewriteFor = (SLOT: number, inner: boolean): PlanRewrite => ({
	key: inner ? 'rg' : 'rf',
	solid: inner,
	textures: [{ slot: SLOT, glslName: 'gB' }],
	code: (src, w) => {
		if (!w && !src.includes(OUT)) return src;
		const f = w ? 'f' : '', P = w ? 'in.worldPos' : 'v_worldPos', M = w ? 'obj.modelMatrix' : 'u_modelMatrix';
		const v = (type: string): string => (w ? 'let' : type);
		const see = (c: string): string => `  ${v('vec4')} g${c} = gSee(${P} + refr${c} * gS, gL);\n`;
		const out = src
			.replace(' + envRefr)', ')')
			.replace('transWeight * 0.7 * (1.0 - absorb)', 'transWeight')
			// Where the background shows, whose colors aren't tone mapped (alpha 0), neither is the glass.
			.replace('acesToneMap(hdr)', 'mix(acesToneMap(hdr), hdr, (1.0 - gG.a) * transWeight)')
			.replace(/(vec4f?\(hdr, )1\.0\)/, inner ? '$1outAlpha)' : '$&')
			.replace(/outAlpha = albedo\.a \* .*;/, `outAlpha = albedo.a${inner ? ` * mix(1.0, gG.a, transWeight)` : ''};`)
			.replace(/\n.* hdr = (.*);/, (line, sum) => `
  ${v('float')} gS = thickness * length(${M}[0].xyz);
  ${v('float')} gL = log2(${w ? 'f32(textureDimensions(gB).x)' : 'float(textureSize(gB, 0).x)'}) * roughness * clamp(${w ? 'mat.' : ''}u_ior * 2.0 - 2.0, 0.0, 1.0);
${see('R')}${see('G')}${see('B')}${line.replace(sum, `${sum} + vec3${f}(gR.r, gG.g, gB.b) * albedo.rgb * volAtten * (vec3${f}(1.0) - Fv) * transWeight`)}`)
			.replaceAll('gB.b', 'gBl.b').replace(' gB = gSee', ' gBl = gSee');
		return w
			? `${out}
@group(1) @binding(${1 + SLOT * 2}) var gB: texture_2d<f32>;
@group(1) @binding(${2 + SLOT * 2}) var gBS: sampler;
fn gSee(p: vec3f, l: f32) -> vec4f {
  let c = frame.viewProj * vec4f(p, 1.0);
  return textureSampleLevel(gB, gBS, vec2f(c.x, -c.y) / c.w * 0.5 + 0.5, l);
}`
			: out.replace(OUT, `${OUT}
uniform mat4 u_viewProj;
uniform highp sampler2D gB;
vec4 gSee(vec3 p, float l) {
  vec4 c = u_viewProj * vec4(p, 1.0);
  return textureLod(gB, c.xy / c.w * 0.5 + 0.5, l);
}`);
	},
});

/** A 3 × 3 tent of taps half a texel apart, from mip level `z` of the pass's input. `xy`: the size of a texel drawn. */
const tent = (w: boolean): string => `${w ? 'var s = vec4f(0.0);' : 'vec4 s = vec4(0.0);'}
  for (${w ? 'var i = 0' : 'int i = 0'}; i < 9; i++) {
    ${w ? 'let o = vec2f(f32(i % 3), f32(i / 3))' : 'vec2 o = vec2(i % 3, i / 3)'} - 1.0;
    s += ${w ? 'textureSampleLevel(src, smp,' : 'textureLod(u_shadowMap,'} (${w ? 'fc.xy' : 'gl_FragCoord.xy'} + o * 0.5 * k.w) * k.xy, k.z) * (2.0 - abs(o.x)) * (2.0 - abs(o.y)) / 16.0;
  }`;
const blurShader = (paramsAt: number) => ({
	label: 'ather3d:refractionBlur',
	wgsl: `@group(0) @binding(0) var<uniform> frame: array<vec4f, ${paramsAt / 4 + 1}>;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(2) @binding(0) var<uniform> m: mat4x4f;
@vertex
fn vs_shadow(@location(0) p: vec3f) -> @builtin(position) vec4f { return m * vec4f(p, 1.0); }
@fragment
fn fs_shadow(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let k = frame[${paramsAt / 4}];
  ${tent(true)}
  return s;
}`,
	glslVertex: '#version 300 es\nlayout(location = 0) in vec3 a_pos;\nvoid main() { gl_Position = vec4(a_pos, 1.0); }',
	glslFragment: `#version 300 es
precision highp float;
uniform vec4 u_shadowParams;
uniform highp sampler2D u_shadowMap;
${OUT}
void main() {
  vec4 k = u_shadowParams;
  ${tent(false)}
  fragColor = s;
}`,
});

type Layout = { readonly shadowParams: number; readonly size: number };

interface Behind {
	readonly blur: GPUPipelineRef;
	readonly tri: GPUBufferRef;
	readonly idx: GPUBufferRef;
	/** Textures by view size, the last used last. */
	readonly views: Map<string, GPUTextureRef[]>;
}
const made = new WeakMap<GraphicsBackend, Behind>();
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) as Mat4;
const fu = new Float32Array(1024);

const isGlass = (m: MaterialData): boolean => m.shading === 'physical' && (m.transmission ?? 0) > 0;
const glassIn = (n: SceneNode, out: SceneNode[] = []): SceneNode[] => {
	if (n.visible) {
		if (n.attachment?.kind === 'mesh' && isGlass(n.attachment.material.value)) out.push(n);
		for (const c of n.children) glassIn(c, out);
	}
	return out;
};

/** What the renderer knows of its last pass, for sorting glass into layers. */
interface View {
	readonly _view: Mat4;
	readonly _viewProj: Mat4;
	readonly _worldAABB: AABB;
	readonly _frustum: { intersectsAABB(b: AABB): boolean };
	_bounds(node: SceneNode, attachment: MeshAttachment): void;
}

/**
 * The layer of each glass mesh in view: 0 with no glass behind it on screen, otherwise one more than the highest of
 * those it overlaps (up to `layers - 1`). The one whose bounds come nearest to the camera is in front.
 */
function layersOf(view: View, nodes: readonly SceneNode[], layers: number): Map<SceneNode, number> {
	const items: Array<{ node: SceneNode; near: number; box: number[] }> = [];
	for (const node of nodes) {
		view._bounds(node, node.attachment as MeshAttachment);
		const { min, max } = view._worldAABB, m = view._viewProj, v = view._view;
		if (!view._frustum.intersectsAABB(view._worldAABB)) continue;
		let near = -Infinity;
		const box = [Infinity, Infinity, -Infinity, -Infinity];
		for (let k = 0; k < 8; k++) {
			const x = k & 1 ? max[0] : min[0], y = k & 2 ? max[1] : min[1], z = k & 4 ? max[2] : min[2];
			const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
			near = Math.max(near, v[2]! * x + v[6]! * y + v[10]! * z);
			for (let a = 0; a < 2; a++) {
				// Past the camera: anywhere on screen.
				const p = (m[a]! * x + m[4 + a]! * y + m[8 + a]! * z + m[12 + a]!) / w;
				box[a] = w > 0 ? Math.min(box[a]!, p) : -Infinity;
				box[2 + a] = w > 0 ? Math.max(box[2 + a]!, p) : Infinity;
			}
		}
		items.push({ node, near, box });
	}
	items.sort((a, b) => a.near - b.near);
	const out = new Map<SceneNode, number>();
	items.forEach(({ node, box }, i) => {
		let layer = 0;
		for (let j = 0; j < i; j++) {
			const o = items[j]!.box;
			if (o[0]! < box[2]! && box[0]! < o[2]! && o[1]! < box[3]! && box[1]! < o[3]!) layer = Math.max(layer, out.get(items[j]!.node)! + 1);
		}
		out.set(node, Math.min(layer, layers - 1));
	});
	return out;
}

function draw(layout: Layout, rewrites: readonly PlanRewrite[], slot: number, layers: number, renderer: Renderer, scene: SceneGraph, world: Mat4, cam: CameraAttachment, aspect: number): readonly [See, FrameStats] | undefined {
	const target = renderer._target;
	// Reflection-probe captures draw glass blended.
	if (target && !target.keepBg) return undefined;
	const nodes = glassIn(scene.root);
	if (!nodes.length) return undefined;
	const b = renderer.backend;
	const into = target?.pass.colorTexture?.descriptor ?? (b as { readonly canvas?: { readonly width: number; readonly height: number } }).canvas;
	const width = Math.max(1, target?.pass.viewport?.[2] ?? into?.width ?? 1), height = Math.max(1, target?.pass.viewport?.[3] ?? into?.height ?? 1);
	const format = b.floatRenderTargets === false ? 'rgba8unorm' : 'rgba16float';
	let r = made.get(b);
	if (!r) {
		r = {
			blur: b.createPipeline({ label: 'ather3d:refractionBlur', shaderId: b.createShader(blurShader(layout.shadowParams)), cullMode: 'none', depthWrite: false, depthTest: false, shadowPass: true, colorTarget: format }),
			tri: b.createBuffer({ label: 'ather3d:refractionTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) }),
			idx: b.createBuffer({ label: 'ather3d:refractionIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) }),
			views: new Map(),
		};
		made.set(b, r);
	}
	const levels = Math.max(1, Math.floor(Math.log2(Math.min(width, height))) - 1);
	const key = `${width},${height}`;
	const texture = (s: number, mipLevelCount: number) => b.createTexture({ label: 'ather3d:refraction', width: Math.max(1, width >> s), height: Math.max(1, height >> s), format, usage: 'render-target', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', mipLevelCount });
	// The half-size chain to blur through, the depth buffer, then a texture per layer of glass.
	const view = r.views.get(key) ?? [texture(1, Math.max(1, levels - 1)), b.createTexture({ label: 'ather3d:refractionDepth', width, height, format: 'depth32float', usage: 'shadow-map' }), texture(0, levels)];
	r.views.delete(key);
	r.views.set(key, view);
	// A window being resized leaves a view behind at every size: a few are kept, for frames that draw several.
	for (const [k, old] of r.views) if (r.views.size > 4) old.forEach((t) => b.destroyTexture(t)), r.views.delete(k);

	const blurPass = (from: GPUTextureRef, level: number, to: GPUTextureRef, mip: number, spread = 1): void => {
		// `spread` 0: a copy, each texel from the one it covers.
		fu.set([1 / Math.max(1, to.descriptor.width >> mip), 1 / Math.max(1, to.descriptor.height >> mip), level, spread], layout.shadowParams);
		b.setFrameUniforms(fu.subarray(0, layout.size), from);
		b.beginPass({ label: 'RefractionBlur', kind: 'shadow', clearColor: [0, 0, 0, 0], colorTexture: to, colorMip: mip });
		b.bindPipeline(r.blur);
		b.setObjectUniforms(identity, identity);
		b.bindGeometry(r.tri, r.idx, 'uint16');
		b.drawIndexed(3);
		b.endPass();
	};
	const render = (into: GPUTextureRef, behind: See, over: boolean): FrameStats => {
		renderer._target = { flip: false, ...target, pass: { label: 'RefractionPass', colorTexture: into, depthTexture: view[1]!, ...(over ? { clearDepth: false } : {}) }, format, keepBg: !over, behind, ...(over ? { again: true } : {}) };
		try {
			return renderer._render(scene, world, cam, aspect);
		} finally {
			renderer._target = target;
		}
	};
	// Each level is the one above it, halved into the other chain and blurred back.
	const blur = (t: GPUTextureRef): void => {
		for (let k = 0; k < levels - 1; k++) blurPass(t, k, view[0]!, k), blurPass(view[0]!, k, t, k + 1);
	};
	let stats = render(view[2]!, (_n, mat) => (isGlass(mat) ? null : undefined), false);
	blur(view[2]!);
	const layerOf = layersOf(renderer as unknown as View, nodes, layers);
	const deepest = Math.max(0, ...layerOf.values());
	const seen = (layer: number, inner: number): NonNullable<ReturnType<See>> => ({ seen: [[slot, view[2 + layer]!]], rewrite: rewrites[inner]! });
	// Each layer's picture is the one below with that layer's glass drawn over it.
	for (let k = 0; k < deepest; k++) {
		const to = (view[3 + k] ??= texture(0, levels));
		blurPass(view[2 + k]!, 0, to, 0, 0);
		const s = render(to, (node, mat) => (isGlass(mat) && layerOf.get(node) === k ? seen(k, mat.alphaMode === 'blend' ? 0 : 1) : null), true);
		stats = { ...stats, drawCalls: stats.drawCalls + s.drawCalls, triangles: stats.triangles + s.triangles };
		blur(to);
	}
	return [(node, mat) => (isGlass(mat) ? seen(layerOf.get(node) ?? 0, 0) : undefined), stats];
}

/** `slot`: the texture slot for the scene behind; `layout`: the renderer's `FRAME_LAYOUT`. */
export const createRefraction = (slot: number, layout: Layout, layers: number): RefractionSupport => draw.bind(null, layout, [rewriteFor(slot, false), rewriteFor(slot, true)], slot, Math.max(1, Math.floor(layers)));
