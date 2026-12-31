// Occlusion culling: what useOcclusionCulling() installs. After a frame, the GPU is asked which meshes' boxes any of its
// depth lets through (occlusion queries); those hidden behind others are left out of the next frames.
import type { CameraAttachment, SceneNode } from '../core/index.ts';
import type { GraphicsBackend } from '../hal/index.ts';
import type { AABB, Mat4 } from '../math/index.ts';
import { setOcclusionSupport } from './index.ts';

type Box = [number, number, number, number, number, number];
interface Verdict { readonly hidden: boolean; readonly eye: readonly number[]; readonly at: readonly number[]; readonly by: number }
/** Draws boxes against the depth, then calls `done` with whether each is hidden, or with `null` if that got lost. */
type Ask = (boxes: readonly Box[], viewProj: Mat4, view: { reverseZ: boolean; depth: number | undefined; viewport: readonly number[] | undefined }, end: () => void, done: (hidden: boolean[] | null) => void) => void;

const CORNER = (w: boolean, i: string): string => {
	const bit = (m: string): string => (w ? `f32((${m}u >> ${i}) & 1u)` : `float((${m} >> ${i}) & 1)`);
	// The corners of a box as one strip of 14.
	return `vec3${w ? 'f' : ''}(${bit('0x287a')}, ${bit('0x02af')}, ${bit('0x31e3')})`;
};
const step = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

function askGL(gl: WebGL2RenderingContext): Ask {
	const p = gl.createProgram()!;
	for (const [type, src] of [[gl.VERTEX_SHADER, `uniform mat4 m; uniform vec3 lo, hi; void main() { gl_Position = m * vec4(mix(lo, hi, ${CORNER(false, 'gl_VertexID')}), 1.0); }`], [gl.FRAGMENT_SHADER, 'void main() {}']] as const) {
		const s = gl.createShader(type)!;
		gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${src}`);
		gl.compileShader(s);
		gl.attachShader(p, s);
	}
	gl.linkProgram(p);
	const at = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(p, n), m = at('m'), lo = at('lo'), hi = at('hi'), none = gl.createVertexArray(), queries: WebGLQuery[] = [], KIND = gl.ANY_SAMPLES_PASSED_CONSERVATIVE;
	return (boxes, viewProj, _view, end, done) => {
		gl.useProgram(p);
		gl.uniformMatrix4fv(m, false, viewProj);
		gl.bindVertexArray(none);
		gl.colorMask(false, false, false, false);
		gl.depthMask(false);
		gl.disable(gl.CULL_FACE);
		gl.enable(gl.DEPTH_TEST);
		boxes.forEach((b, i) => {
			gl.uniform3f(lo, b[0], b[1], b[2]);
			gl.uniform3f(hi, b[3], b[4], b[5]);
			gl.beginQuery(KIND, (queries[i] ??= gl.createQuery()!));
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 14);
			gl.endQuery(KIND);
		});
		gl.bindVertexArray(null);
		gl.colorMask(true, true, true, true);
		gl.depthMask(true);
		end();
		const look = (): void => {
			if (gl.isContextLost()) done(null);
			else if (!gl.getQueryParameter(queries[boxes.length - 1]!, gl.QUERY_RESULT_AVAILABLE)) setTimeout(look, 4);
			else done(boxes.map((_, i) => !gl.getQueryParameter(queries[i]!, gl.QUERY_RESULT)));
		};
		setTimeout(look);
	};
}

function askGPU(device: GPUDevice, texture: (id: number | undefined) => GPUTexture): Ask {
	const module = device.createShaderModule({ code: `@group(0) @binding(0) var<uniform> m: mat4x4f;
@vertex fn v(@builtin(vertex_index) i: u32, @location(0) lo: vec3f, @location(1) hi: vec3f) -> @builtin(position) vec4f { return m * vec4f(mix(lo, hi, ${CORNER(true, 'i')}), 1.0); }` });
	const pipes = new Map<boolean, GPURenderPipeline>(), layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 1, buffer: {} }] }), matrix = device.createBuffer({ size: 64, usage: 0x48 });
	const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: matrix } }] });
	const pipe = (reverse: boolean): GPURenderPipeline => {
		let p = pipes.get(reverse);
		if (!p) pipes.set(reverse, (p = device.createRenderPipeline({
			layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
			vertex: { module, buffers: [{ arrayStride: 24, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] }] },
			primitive: { topology: 'triangle-strip' },
			depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: reverse ? 'greater-equal' : 'less-equal' },
		})));
		return p;
	};
	let size = 0, set: GPUQuerySet, vertices: GPUBuffer, out: GPUBuffer, read: GPUBuffer;
	return (all, viewProj, { reverseZ, depth, viewport: v }, end, done) => {
		end();
		// As many as one query set holds; the rest are drawn.
		const boxes = all.slice(0, 4096), n = boxes.length;
		if (n > size) {
			if (size) for (const b of [set!, vertices!, out!, read!]) b.destroy();
			size = Math.min(4096, Math.max(64, n * 2));
			(set = device.createQuerySet({ type: 'occlusion', count: size })), (vertices = device.createBuffer({ size: size * 24, usage: 0x28 })), (out = device.createBuffer({ size: size * 8, usage: 0x204 })), (read = device.createBuffer({ size: size * 8, usage: 9 }));
		}
		device.queue.writeBuffer(matrix, 0, viewProj as Float32Array<ArrayBuffer>);
		device.queue.writeBuffer(vertices, 0, new Float32Array(boxes.flat()));
		const e = device.createCommandEncoder(), pass = e.beginRenderPass({ colorAttachments: [], occlusionQuerySet: set, depthStencilAttachment: { view: texture(depth).createView(), depthLoadOp: 'load', depthStoreOp: 'store' } });
		if (v) pass.setViewport(v[0]!, v[1]!, v[2]!, v[3]!, 0, 1);
		pass.setPipeline(pipe(reverseZ));
		pass.setBindGroup(0, group);
		pass.setVertexBuffer(0, vertices);
		for (let i = 0; i < n; i++) {
			pass.beginOcclusionQuery(i);
			pass.draw(14, 1, 0, i);
			pass.endOcclusionQuery();
		}
		pass.end();
		e.resolveQuerySet(set, 0, n, out, 0);
		e.copyBufferToBuffer(out, 0, read, 0, n * 8);
		device.queue.submit([e.finish()]);
		const from = read;
		from.mapAsync(1, 0, n * 8).then(
			() => {
				const r = new BigUint64Array(from.getMappedRange(0, n * 8)), hidden = Array.from(r, (x) => x === 0n);
				from.unmap();
				done(hidden);
			},
			() => done(null),
		);
	};
}

interface Inner { readonly _device?: GPUDevice | null; readonly _gl?: WebGL2RenderingContext | null; readonly _gpuTextures?: Map<number, GPUTexture>; readonly _depthTex?: GPUTexture }
/** What each camera knows: the last verdicts, where it was a frame ago, and whether an answer is on its way. */
interface State { verdicts: Map<SceneNode, Verdict>; eye: readonly number[]; ask: Ask; recoveries: number; busy: boolean }
const states = new WeakMap<GraphicsBackend, WeakMap<CameraAttachment, State>>();

/**
 * Leaves out meshes that others hide: walls, terrain and buildings in front of detailed things. The answer comes from the
 * GPU a few frames later, so a mesh that comes into sight can appear a frame or two late; boxes are grown by how fast the camera and
 * the mesh move, to make that rare. `triangles`: only meshes (with their instances) of at least so many are asked
 * about (default 300), as asking costs about as much as drawing a small one. Shadows are not affected. It works for the
 * canvas, render targets and post-processing; WebXR views and probe captures draw everything. `false` turns it off.
 */
export function useOcclusionCulling(options: { readonly triangles?: number } | false = {}): void {
	const least = options ? (options.triangles ?? 300) : 0;
	setOcclusionSupport(options ? (renderer, cam, world, reverseZ) => {
		const target = renderer._target, b = renderer.backend, inner = b as unknown as Inner, final = !target?.behind;
		if (target?.flip || target?.projection || (!inner._device && !inner._gl)) return undefined;
		let cams = states.get(b), s = cams?.get(cam);
		if (!cams) states.set(b, (cams = new WeakMap()));
		const eye = [world[12]!, world[13]!, world[14]!];
		if (!s || s.recoveries !== b.recoveryCount) cams.set(cam, (s = { verdicts: new Map(), eye, recoveries: b.recoveryCount, busy: false, ask: inner._device ? askGPU(inner._device, (id) => (id === undefined ? inner._depthTex! : inner._gpuTextures!.get(id)!)) : askGL(inner._gl!) }));
		const state = s, moved = step(eye, state.eye), boxes: Box[] = [], asked: [SceneNode, Omit<Verdict, 'hidden'>][] = [];
		if (final) state.eye = eye;
		return {
			hides(node, { min, max }: AABB) {
				const a = node.attachment;
				if (a?.kind !== 'mesh' || a.material.value.depthTest === false || (a.geometry.value.indices.length / 3) * (a.instances ? a.instances.length / 16 : 1) < least) return false;
				const was = state.verdicts.get(node), at = [0, 1, 2].map((k) => (min[k]! + max[k]!) / 2);
				if (final && !state.busy) {
					const by = step(max, min) * 0.02 + 4 * (moved + (was ? step(at, was.at) : 0)), near = by + cam.near * 2;
					// One around the camera is in sight.
					if (eye.some((v, k) => v < min[k]! - near || v > max[k]! + near)) boxes.push([min[0] - by, min[1] - by, min[2] - by, max[0] + by, max[1] + by, max[2] + by]), asked.push([node, { eye, at, by }]);
				}
				// It holds for as long as nothing moved further than the box was grown.
				return !!was?.hidden && step(eye, was.eye) + step(at, was.at) <= was.by;
			},
			test(viewProj, end) {
				if (!boxes.length) {
					if (final && !state.busy) state.verdicts.clear();
					return end();
				}
				state.busy = true;
				state.ask(boxes, viewProj, { reverseZ, depth: target?.pass.colorTexture ? target.pass.depthTexture?.id : undefined, viewport: target?.pass.viewport }, end, (hidden) => {
					state.busy = false;
					state.verdicts = new Map(hidden ? asked.map(([n, v], i) => [n, { ...v, hidden: !!hidden[i] }]) : []);
				});
			},
		};
	} : undefined);
}
