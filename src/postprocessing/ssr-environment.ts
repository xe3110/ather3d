// What materials show of the environment and the reflection probes, for ./ssr.ts: where a ray meets something on screen, it
// hides that. Loaded when a scene may have either. It imports only types, so that nothing an app has moves into its chunk.
import type { CameraAttachment, SceneNode } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import type { PlanRewrite, Renderer } from '../renderer/index.ts';
import type { PostPassContext } from './index.ts';

/**
 * A material's own shader, with what of its color is the environment's reflection in place of the color. `blended`: as
 * much of it as blending leaves, by the shader's alpha or `alpha`.
 */
const rewrite = (key: string, blended = false, alpha?: string): PlanRewrite => ({
	key,
	code(src, wgsl) {
		const v3 = wgsl ? 'vec3f' : 'vec3';
		const p = wgsl ? 'mat.' : '', phong = /\+ (sampleEnv\(.*)\) \* \S+;/.exec(src);
		const own = / envRefl = /.test(src) ? 'envRefl' : / envSpec = /.test(src) ? `envSpec * mix(1.0, ao, roughness) * ${p}u_envMapIntensity` : phong ? `${phong[1]} * ${p}u_envMapIntensity` : `${v3}(0.0)`;
		return src
			// Glass shows the scene in place of this.
			.replace(' + envRefr)', alpha ? ')' : '$&')
			.replace(/\n.* hdr = .*;/, `$&\n  ${wgsl ? 'var' : v3} gE = ${own};`)
			// Fog covers it as it does the rest.
			.replace(/\n +hdr = mix\(hdr, \S+, (.*)\);/, `$&\n  gE = mix(gE, ${v3}(0.0), $1);`)
			// Tone mapped (8-bit targets), it is what the color would lack without it.
			.replace(/(vec4f?\()(hdr|acesToneMap\(hdr\)), ([\w.]+)\)/, (_, v, c, a) => `${v}${c === 'hdr' ? 'gE' : '(acesToneMap(hdr) - acesToneMap(hdr - gE))'}${blended ? ` * ${alpha ?? a}` : ''}, 1.0)`);
	},
});
const solid = rewrite('se'), blended = rewrite('sb', true), glass = rewrite('sg', true, 'albedo.a');

const reflects = (n: SceneNode): boolean => n.visible && (n.attachment?.kind === 'reflection-probe' || n.children.some(reflects));

/** The environment's part of the picture on `nodes`, or nothing when the scene has none. `refracting`: whether glass is drawn with what is behind it. */
export function environmentOn(ctx: PostPassContext, nodes: readonly SceneNode[], refracting: boolean): GPUTextureRef | undefined {
	const { renderer, scene, camera } = ctx;
	const own = (n: SceneNode): boolean => n.attachment?.kind === 'mesh' && !!n.attachment.material.value.envMapTexture;
	if (!nodes.length || !(scene.environment || nodes.some(own) || reflects(scene.root))) return undefined;
	const drawn = new Set(nodes), P = renderer._proj.slice(), target = renderer._target;
	const colorTexture = ctx.texture('ssr:environment');
	renderer._target = {
		pass: { label: 'Post:ssr:environment', colorTexture, depthTexture: ctx.texture('ssr:depth', 1, 'depth32float' as PostPassContext['format']) },
		flip: false,
		// The frame's projection, jitter included.
		adjust: (p) => void p.set(P),
		format: ctx.format,
		again: true,
		behind(node, mat) {
			const clear = mat.shading === 'physical' && mat.transmission! > 0, own = clear && refracting ? glass : (mat.alphaMode ?? (clear ? 'blend' : '')) === 'blend' ? blended : solid;
			// Rays start only from what is in the depth.
			return drawn.has(node) && (mat.depthWrite ?? own !== blended) ? { seen: [], rewrite: own } : null;
		},
	} satisfies Renderer['_target'];
	try {
		renderer._render(scene, camera.worldMatrix, camera.attachment as CameraAttachment, ctx.width / ctx.height);
	} finally {
		renderer._target = target;
	}
	return colorTexture;
}
