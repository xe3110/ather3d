// Draws chosen meshes over the scene's depth into a texture, for passes that need to know more about them than their
// color: which ones are selected, how they moved, how they reflect.
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef } from '../hal/index.ts';
import { instanceCountOf, packUVTransform, uploadedTexture } from '../renderer/index.ts';
import { toWGSL } from '../shading/dual.ts';
import { FRAME_LAYOUT, MATERIAL_UNIFORM_FLOATS } from '../shading/index.ts';
import { instanceNormal } from '../shading/instance-normal.ts';
import { declarations, nameOf } from './dual.ts';
import { POST_PARAMS, type PostPassContext } from './index.ts';
import type { createObjectMaps } from './object-maps.ts';
import { VIEW, depthDeclaration, viewOf } from './view.ts';

/** What some meshes need besides: their textures (./object-maps.ts), or where their vertices were (./vertex-motion.ts). Both load on demand. */
export interface ObjectExtra {
	readonly key: string;
	/**
	 * Changes the shaders: WGSL, or GLSL's vertex or fragment shader. In them `pos`, `nor` and `inst` are the vertex and its
	 * instance matrix, written `(pos)` and `(inst)` where a frame ago is meant.
	 */
	patch(source: string, stage: 'wgsl' | 'vertex' | 'fragment'): string;
	readonly uvSets?: number;
	readonly buffers?: (GPUBufferRef | null)[];
	/** Values for `params[12]` on. */
	readonly params?: readonly number[];
	readonly textures?: readonly (GPUTextureRef | null)[];
}

export interface ObjectDraw {
	readonly key: string;
	/**
	 * What the vertex shader hands on besides its clip position: `prev * second * position` with `'position'`, and
	 * `second * normal` with `'normal'` (`prev` the last frame's view-projection, `second` one a mesh).
	 */
	readonly varying: 'position' | 'normal';
	/** `vec4 run(vec4 a, vec4 b)`: `a` the clip position, `b` the varying. `behind(a)`: how far what shows there is in front of the mesh, over its distance. */
	readonly code: string;
	/** Whether all of the materials' textures bear on it, not only displacement maps. */
	readonly surface?: boolean;
	readonly prev?: boolean;
	/** A mesh's `second` matrix, `params[0]`, and what else it needs. */
	readonly each?: (node: SceneNode, mesh: MeshAttachment) => readonly [second: Float32Array, params?: readonly number[], extra?: ObjectExtra | undefined];
	/** Draw where it is without the frame's jitter, for passes after temporal antialiasing. */
	readonly still?: boolean;
	/** Draw over what the texture holds. */
	readonly over?: boolean;
}

/** Whether the device can hold more than colors in a texture. */
export const hasFloat = (ctx: PostPassContext): boolean => ctx.backend.floatRenderTargets !== false;

let maps: ReturnType<typeof createObjectMaps> | undefined;
let loading: Promise<void> | undefined;

const BEHIND = `float behind(vec4 a) {
  float z = viewZ(a.z / a.w);
  return (viewZ(depthAt(ndcUV(a.xy / a.w))) - z) / abs(z);
}
`;

/** The visible triangle meshes at and below `root`. */
export function meshesOf(root: SceneNode, out: SceneNode[] = []): SceneNode[] {
	if (!root.visible) return out;
	const a = root.attachment;
	if (a?.kind === 'mesh' && (a.geometry.value.topology ?? 'triangles') === 'triangles' && !a.placed) out.push(root);
	for (const c of root.children) meshesOf(c, out);
	return out;
}

export function drawObjects(ctx: PostPassContext, nodes: readonly SceneNode[], target: GPUTextureRef, draw: ObjectDraw): void {
	const { backend: b, renderer } = ctx;
	const v = viewOf(ctx);
	const make = (key: string, extras: readonly ObjectExtra[]): GPUPipelineRef => {
		const size = POST_PARAMS + (extras[0]?.params?.length ?? 0) / 4;
		const code = VIEW + BEHIND + draw.code;
		const patched = (source: string, stage: Parameters<ObjectExtra['patch']>[1]) => extras.reduce((t, e) => e.patch(t, stage), source);
		const vary = (frame: string, second: string, v4: string) => (draw.varying === 'position' ? `${frame} * (${second} * ((inst) * ${v4}((pos), 1.0)))` : `${second} * (inst * ${v4}(${instanceNormal('nor', v4.replace('4', '3'), 'inst')}, 0.0))`);
		return b.createPipeline({
			label: `Post:${key}`,
			shaderId: b.createShader({
				label: `Post:${key}`,
				wgsl: patched(
					`struct Frame { a: mat4x4f, b: mat4x4f }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(2) @binding(0) var<uniform> obj: Frame;
${declarations(true, 0, MATERIAL_UNIFORM_FLOATS, size)}${depthDeclaration(true, 0, nameOf(true, 0))}
struct Out { @builtin(position) p: vec4f, @location(0) a: vec4f, @location(1) b: vec4f }
@vertex
fn vs_shadow(@location(0) pos: vec3f, @location(1) nor: vec3f, @location(3) i0: vec4f, @location(4) i1: vec4f, @location(5) i2: vec4f, @location(6) i3: vec4f) -> Out {
  let inst = mat4x4f(i0, i1, i2, i3);
  let c = frame.a * (obj.a * (inst * vec4f(pos, 1.0)));
  return Out(c, c, ${vary('frame.b', 'obj.b', 'vec4f')});
}
${toWGSL(code)}
@fragment
fn fs_shadow(in: Out) -> @location(0) vec4f {
  _ = mat.params[0];
  _ = depthAt(vec2f(0.0));
  return run(in.a, in.b);
}`,
					'wgsl',
				),
				glslVertex: patched(
					`#version 300 es
precision highp float;
layout(location = 0) in vec3 pos;
layout(location = 1) in vec3 nor;
layout(location = 3) in mat4 inst;
uniform mat4 u_viewProj, u_lightViewProj, u_modelMatrix, u_normalMatrix;
out vec4 v_a, v_b;
void main() {
  gl_Position = v_a = u_viewProj * (u_modelMatrix * (inst * vec4(pos, 1.0)));
  v_b = ${vary('u_lightViewProj', 'u_normalMatrix', 'vec4')};
}`,
					'vertex',
				),
				glslFragment: patched(
					`#version 300 es
${declarations(false, 0, 0, size)}${depthDeclaration(false, 0, nameOf(false, 0))}
in vec4 v_a, v_b;
${code}
void main() { fragColor = run(v_a, v_b); }`,
					'fragment',
				),
			}),
			cullMode: 'none',
			depthWrite: false,
			depthTest: false,
			shadowPass: true,
			shadowMaterial: true,
			receiveShadows: false,
			materialTextures: [0, ...(extras[0]?.textures ?? [])].map((_, slot) => ({ slot, glslName: nameOf(false, slot) })),
			uvSets: extras.at(-1)?.uvSets ?? 0,
			colorTarget: target.descriptor.format as PostPassContext['format'],
		});
	};
	const frame = new Float32Array(FRAME_LAYOUT.size);
	frame.set(draw.still ? v.viewProj : renderer._viewProj);
	if (draw.prev) frame.set(v.prevViewProj, 16);
	b.setFrameUniforms(frame);
	b.beginPass({ label: `Post:${draw.key}`, kind: 'shadow', clearColor: [0, 0, 0, 0], colorTexture: target, ...(draw.over ? { clearDepth: false } : {}) });
	for (const node of nodes) {
		const mesh = node.attachment as MeshAttachment, count = instanceCountOf(mesh), mat = mesh.material.value;
		if (!count) continue;
		// Textures that bear on it: until the code for them is there, it is drawn without.
		if (draw.surface ? Object.keys(mat).some((k) => k.endsWith('Texture')) : mat.displacementTexture)
			loading ??= import('./object-maps.ts').then((c) => void (maps = c.createObjectMaps({ uploadedTexture, packUVTransform, toWGSL, nameOf })), console.warn);
		const [second, params, motion] = draw.each?.(node, mesh) ?? [node.worldMatrix];
		const extras = [maps?.(mat, !!draw.surface), motion].filter((e) => !!e);
		const key = draw.key + extras.map((e) => e.key).join('');
		let pipeline = ctx.pipelines.get(key);
		if (!pipeline) ctx.pipelines.set(key, (pipeline = make(key, extras)));
		b.bindPipeline(pipeline);
		b.setObjectUniforms(node.worldMatrix, second);
		const more = extras[0]?.params ?? [], uniforms = new Float32Array(MATERIAL_UNIFORM_FLOATS + POST_PARAMS * 4 + more.length);
		uniforms.set(params ?? [], MATERIAL_UNIFORM_FLOATS);
		uniforms.set([1 / ctx.width, 1 / ctx.height, ctx.width, ctx.height, ...v.params, ...more], MATERIAL_UNIFORM_FLOATS + 16);
		b.setMaterialUniforms(uniforms, ctx.depth, ...(extras[0]?.textures ?? []));
		renderer._drawGeometry(node, mesh, null, count, renderer._deformedBuffers, extras.at(-1)?.buffers);
	}
	b.endPass();
}
