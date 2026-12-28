// How far each pixel moved since the last frame, for motion blur and temporal antialiasing: from the camera's motion,
// and for the meshes that moved, from a texture they are drawn into.
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import type { PostPassContext } from './index.ts';
import { drawObjects, hasFloat, meshesOf } from './objects.ts';

/** `velocityAt(uv)`: the motion there, in uv. `tex1` must be `velocityTexture()`. */
export const VELOCITY = `vec2 velocityAt(vec2 uv) {
  vec4 o = tex1(uv);
  if (o.w > 1.5) { return o.xy; }
  vec4 q = mat4(params[8], params[9], params[10], params[11]) * vec4(viewPos(uv), 1.0);
  return uv - ndcUV(q.xy / q.w);
}
`;

let vertices: typeof import('./vertex-motion.ts') | undefined;
let loading: Promise<void> | undefined;

/** Per processor: the frame its texture is of, and where each mesh was in it. */
const seen = new WeakMap<object, { frame: number; texture?: GPUTextureRef; at: WeakMap<SceneNode, Float32Array> }>();

/** The motion of the meshes that moved, drawn once a frame however many passes ask. Its alpha is 2 where one is. */
export function velocityTexture(ctx: PostPassContext): GPUTextureRef {
	const float = hasFloat(ctx), texture = ctx.texture('velocity', 1, float ? 'rgba16float' : undefined);
	let s = seen.get(ctx.owner);
	if (!s) seen.set(ctx.owner, (s = { frame: -1, at: new WeakMap() }));
	if (s.frame === ctx.frame && s.texture === texture) return texture;
	s.frame = ctx.frame;
	s.texture = texture;
	const { at } = s;
	const nodes = meshesOf(ctx.scene.root);
	if (ctx.renderer._deformedBuffers.size || nodes.some((n) => (n.attachment as MeshAttachment).instances)) loading ??= import('./vertex-motion.ts').then((m) => void (vertices = m), console.warn);
	// 8-bit textures can't hold it: on a device with no others, meshes count as still.
	if (float) {
		const own = vertices?.vertexMotion(ctx, nodes);
		const moved = nodes.filter((n) => at.has(n) && (own?.has(n) || at.get(n)!.some((v, i) => v !== n.worldMatrix[i])));
		drawObjects(ctx, moved, texture, {
			key: 'velocity',
			varying: 'position',
			prev: true,
			each: (n) => [at.get(n)!, [], own?.get(n)],
			code: `vec4 run(vec4 a, vec4 b) {
  if (abs(behind(a)) > 0.01) { discard; }
  return vec4(ndcUV(a.xy / a.w) - ndcUV(b.xy / b.w), 0.0, 2.0);
}`,
		});
	}
	for (const n of nodes) {
		const m = at.get(n);
		if (m) m.set(n.worldMatrix);
		else at.set(n, n.worldMatrix.slice());
	}
	return texture;
}
