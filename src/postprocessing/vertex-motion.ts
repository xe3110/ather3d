// How the vertices of skinned and morphed meshes, and instances, moved since the last frame, for ./velocity.ts. Loaded when a
// scene has one.
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import type { PostPassContext } from './index.ts';
import type { ObjectExtra } from './objects.ts';

/** Where each processor's instances were in the frame it drew last. */
const instances = new WeakMap<object, WeakMap<SceneNode, Float32Array>>();

/** What to draw `nodes`' motion with, for those with any of their own. Call it once a frame. */
export function vertexMotion(ctx: PostPassContext, nodes: readonly SceneNode[]): Map<SceneNode, ObjectExtra> {
	const { renderer, backend, owner, frame } = ctx;
	const out = new Map<SceneNode, ObjectExtra>();
	let arrays = instances.get(owner);
	if (!arrays || !frame) instances.set(owner, (arrays = new WeakMap()));
	for (const node of nodes) {
		const { instances: now, lastInstances: own } = node.attachment as MeshAttachment, then = own ? own() : arrays.get(node), d = renderer._deformedBuffers.get(node);
		const vertices = d?.previous?.[1] === frame - 1 ? d.previous[0] : null;
		const moved = now && then && now !== then && now.length === then.length ? renderer._getOrCreateInstanceBuffer(then) : null;
		// A batch writes every frame's into one array.
		if (own && moved) backend.writeBuffer(moved, then!);
		if (now) arrays.set(node, now);
		if (vertices || moved)
			out.set(node, {
				key: `${vertices ? ':vertices' : ''}${moved ? ':instances' : ''}`,
				uvSets: (vertices ? 128 : 0) | (moved ? 256 : 0),
				buffers: [null, null, null, null, null, null, vertices, moved],
				patch(t, stage) {
					const [v3, m4, inputs] =
						stage === 'wgsl'
							? ['vec3f', 'mat4x4f(o0, o1, o2, o3)', (vertices ? ', @location(7) w0: vec4f, @location(8) w1: vec4f' : '') + (moved ? ', @location(11) o0: vec4f, @location(12) o1: vec4f, @location(13) o2: vec4f, @location(14) o3: vec4f' : '')]
							: ['vec3', 'old', (vertices ? 'layout(location = 7) in vec4 w0;\nlayout(location = 8) in vec4 w1;\n' : '') + (moved ? 'layout(location = 11) in mat4 old;\n' : '')];
					if (vertices) t = t.replace(/\(pos\)(, nor)?/, (_, n) => `w0.xyz${n ? `, ${v3}(w0.w, w1.xy)` : ''}`);
					if (moved) t = t.replace('(inst)', m4);
					return stage === 'wgsl' ? t.replace('i3: vec4f', `i3: vec4f${inputs}`) : stage === 'vertex' ? t.replace('uniform', `${inputs}uniform`) : t;
				},
			});
	}
	// Once everything has drawn with them, this frame's vertices become the last one's, and the next go where those were.
	ctx.atEnd(() => {
		for (const d of renderer._deformedBuffers.values()) {
			const free = d.previous?.[0] ?? backend.createBuffer(d.vertexBuffer.descriptor);
			d.previous = [d.vertexBuffer, frame];
			d.vertexBuffer = free;
		}
	});
	return out;
}
