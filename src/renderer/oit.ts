// Order-independent transparency (weighted blended, after McGuire & Bavoil). One more pass draws the see-through meshes
// into a float texture, all added up, the nearer ones counting for more: their mean color at each pixel. The main pass
// then draws each of them in that color, blended by its own alpha, so any order gives the same picture. That keeps the
// canvas's antialiasing, and needs one texture and no second render target.
import type { MaterialData, SceneNode } from '../core/index.ts';
import type { BlendState, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import { effects, FRAME_LAYOUT, MATERIAL_TEXTURE_SLOT_COUNT, type RenderEffect } from '../shading/index.ts';
import { setOITSupport, type OITSupport, type PlanRewrite } from './index.ts';

const SLOT = MATERIAL_TEXTURE_SLOT_COUNT + 4;
const blend = (src: 'one' | 'zero'): BlendState => {
	const c = { srcFactor: src, dstFactor: 'one', operation: 'add' } as const;
	return { color: c, alpha: c };
};
const over = { dstFactor: 'one-minus-src-alpha', operation: 'add' } as const;

/** The fragment shader with `edit` made to its color `c`; `p`: the pixel. */
const edited = (edit: (wgsl: boolean, p: string) => string, head: (wgsl: boolean) => string = () => '') => (src: string, wgsl: boolean): string => {
	if (wgsl)
		return src.replace(/fn fs_main\((.*?)\) -> (@location\(0\) vec4f|CapOut) \{/, (_all, args: string, type: string) => `fn oitColor(${args.replace(/@builtin\(front_facing\) /, '')}) -> ${type === 'CapOut' ? type : 'vec4f'} {`)
			.replace(/@fragment\s*(fn oitColor\((.*?)\) -> (\w+) \{)/, (_all, fn: string, args: string, type: string) => {
				const cap = type === 'CapOut', p = 'in.clipPos';
				return `${head(true)}
@fragment
fn fs_main(${args.replace(/\bff:/, '@builtin(front_facing) ff:')}) -> ${cap ? type : '@location(0) vec4f'} {
  var o = oitColor(${args.includes('ff:') ? 'in, ff' : 'in'});
  var c = o${cap ? '.color' : ''};
  ${edit(true, p)}
  ${cap ? 'o.color = c;\n  return o;' : 'return c;'}
}
${fn}`;
			});
	const main = src.lastIndexOf('void main()');
	return src.includes('out vec4 fragColor;') ? `${src.slice(0, main)}${head(false)}\nvoid oitColor()${src.slice(main + 11)}\nvoid main() {\n  oitColor();\n  vec4 c = fragColor;\n  ${edit(false, 'gl_FragCoord')}\n  fragColor = c;\n}` : src;
};

/** Adds up: from the nearest see-through mesh's front to the farthest's back, a pixel's weight falls 16,000 times. */
const gather: PlanRewrite = {
	key: 'oa',
	blend: blend('one'),
	code: edited((w, p) => {
		const fx = w ? 'frame.fx[8]' : 'u_fx[8]', d = w ? `select(1.0 / ${p}.w, ${p}.z, ${p}.w == 1.0)` : `(${p}.w == 1.0 ? ${p}.z : 1.0 / ${p}.w)`;
		return `c.a *= 16.0 * exp2(-14.0 * clamp((${d} - ${fx}.z) * ${fx}.w, 0.0, 1.0));
  c = vec4${w ? 'f' : ''}(min(c.rgb, vec3${w ? 'f' : ''}(500.0)) * c.a, c.a);`;
	}),
};
/** What isn't see-through only hides what is behind it. */
const hide: PlanRewrite = { key: 'oh', blend: blend('zero'), code: edited((w) => `c = vec4${w ? 'f' : ''}(0.0);`) };
const show: PlanRewrite = {
	key: 'os',
	blend: { color: { srcFactor: 'src-alpha', ...over }, alpha: { srcFactor: 'one', ...over } },
	textures: [{ slot: SLOT, glslName: 'oitTex' }],
	code: edited(
		(w, p) => (w ? `let m = textureSampleLevel(oitTex, oitSmp, ${p}.xy / vec2f(textureDimensions(oitTex)), 0.0);\n  if (m.a > 0.0) { c = vec4f(m.rgb / m.a, c.a); }` : `vec4 m = texelFetch(oitTex, ivec2(${p}.xy), 0);\n  if (m.a > 0.0) c.rgb = m.rgb / m.a;`),
		(w) => (w ? `@group(1) @binding(${1 + SLOT * 2}) var oitTex: texture_2d<f32>;\n@group(1) @binding(${2 + SLOT * 2}) var oitSmp: sampler;` : 'uniform highp sampler2D oitTex;'),
	),
};

/** How deep the see-through meshes reach, for the shaders: from where, and 1 ÷ how far. */
let from = 0, scale = 0;
const effect: RenderEffect = {
	frame(fu) {
		fu[FRAME_LAYOUT.effects + 34] = from;
		fu[FRAME_LAYOUT.effects + 35] = scale;
	},
	draw: () => null,
};
/** Color and depth by size, the last used last. */
const made = new WeakMap<GraphicsBackend, Map<string, readonly [GPUTextureRef, GPUTextureRef]>>();

const draw: OITSupport = (behind, renderer, scene, world, cam, aspect) => {
	const target = renderer._target, b = renderer.backend;
	// Reflection-probe captures stay as they are.
	if ((target && !target.keepBg) || b.floatRenderTargets === false) return behind;
	const seen = behind?.[0], clear = (node: SceneNode, m: MaterialData): boolean => renderer._effectiveAlphaMode(m) === 'blend' && !m.blend && m.depthTest !== false && m.customShader?.kind !== 'raw' && !seen?.(node, m);
	const len = Math.hypot(world[8]!, world[9]!, world[10]!) || 1, z = [8, 9, 10].map((k) => -world[k]! / len);
	let lo = Infinity, hi = -Infinity;
	const find = (n: SceneNode): void => {
		if (!n.visible) return;
		const a = n.attachment;
		if (a?.kind === 'mesh' && clear(n, a.material.value)) {
			renderer._bounds(n, a);
			const { min, max } = renderer._worldAABB;
			let mid = 0, half = 0;
			for (let k = 0; k < 3; k++) (mid += ((min[k]! + max[k]!) / 2 - world[12 + k]!) * z[k]!), (half += Math.abs(((max[k]! - min[k]!) / 2) * z[k]!));
			(lo = Math.min(lo, mid - half)), (hi = Math.max(hi, mid + half));
		}
		n.children.forEach(find);
	};
	scene.update();
	find(scene.root);
	(lo = Math.max(lo, cam.near)), (hi = Math.min(hi, cam.far));
	if (!(hi >= lo)) return behind;
	(from = lo), (scale = 1 / Math.max(1e-6, hi - lo));
	if (cam.ortho) {
		// Such a view's depth goes evenly from 0 to 1, from 1 to 0 in reverse, and on WebGL from a half to 1.
		const gl = b.kind === 'webgl2', to = (gl ? 0.5 : cam.reverseZ ? -1 : 1) / (cam.far - cam.near);
		(from = (gl ? 0.5 : cam.reverseZ ? 1 : 0) + (lo - cam.near) * to), (scale /= to);
	}

	const v = target?.pass.viewport, into = target?.pass.colorTexture?.descriptor ?? (b as { readonly canvas?: { readonly width: number; readonly height: number } }).canvas, mip = target?.pass.colorMip ?? 0;
	const width = Math.max(1, v ? v[0] + v[2] : (into?.width ?? 1) >> mip), height = Math.max(1, v ? v[1] + v[3] : (into?.height ?? 1) >> mip), key = `${width},${height}`;
	let sizes = made.get(b);
	if (!sizes) made.set(b, (sizes = new Map()));
	const own = sizes.get(key) ?? ([
		b.createTexture({ label: 'ather3d:oit', width, height, format: 'rgba16float', usage: 'render-target', magFilter: 'nearest', minFilter: 'nearest' }),
		b.createTexture({ label: 'ather3d:oitDepth', width, height, format: 'depth32float', usage: 'shadow-map' }),
	] as const);
	sizes.delete(key);
	sizes.set(key, own);
	for (const [k, old] of sizes) if (sizes.size > 4) old.forEach((t) => b.destroyTexture(t)), sizes.delete(k);

	renderer._target = {
		flip: false,
		...target,
		pass: { label: 'OITPass', colorTexture: own[0], depthTexture: own[1], clearColor: [0, 0, 0, 0], ...(v ? { viewport: v } : {}) },
		format: 'rgba16float',
		keepBg: false,
		again: !!target?.again || !!behind,
		like: target,
		behind: (node, m) => (m.depthTest === false || (seen && seen(node, m) !== undefined) ? null : clear(node, m) ? { seen: [], rewrite: gather } : renderer._effectiveAlphaMode(m) === 'blend' ? null : { seen: [], rewrite: hide }),
	};
	try {
		const stats = renderer._render(scene, world, cam, aspect), was = behind?.[1];
		return [
			(node, m) => (clear(node, m) ? { seen: [[SLOT, own[0]]], rewrite: show } : seen?.(node, m)),
			was ? { ...stats, drawCalls: stats.drawCalls + was.drawCalls, triangles: stats.triangles + was.triangles, shadowDrawCalls: was.shadowDrawCalls } : stats,
		];
	} finally {
		renderer._target = target;
	}
};

/**
 * See-through surfaces no longer depend on the order they are drawn in: those that cross one another, the front and back
 * of one mesh, instances of one draw. Without it, meshes are sorted by their centers, as in Three.js. Where several
 * overlap, their colors mix by how near each is, which is close to right but not exact; how much of the background shows
 * is exact. Scenes with see-through meshes in view are drawn twice. Materials with a `blend` of their own stay as they are,
 * and so does glass that `useRefraction()` bends. It needs float render targets, else nothing changes. `false` turns it off.
 */
export function useOIT(on = true): void {
	if (on && !effects.includes(effect)) effects.push(effect);
	setOITSupport(on ? draw : undefined);
}
