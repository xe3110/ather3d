// The stencil buffer: what useStencil() installs. The backends keep depth alone; once on, every depth buffer they make has
// 8 more bits a pixel, every pass clears or keeps those with its depth, and materials that ask test and change them.
import { GPU_COMPRESSION_FEATURES, setStencilSupport, type PipelineDescriptor } from '../hal/index.ts';
import { effects, type RenderEffect } from '../shading/index.ts';

export type StencilOp = 'keep' | 'zero' | 'replace' | 'invert' | 'increment-clamp' | 'decrement-clamp' | 'increment-wrap' | 'decrement-wrap';
export interface StencilOptions {
	/** What is compared and written, 0 to 255 (default 1). Every frame starts from 0. */
	readonly ref?: number;
	/** Where the material draws: where `ref` is that to what the pixel holds (default `'always'`). */
	readonly compare?: 'always' | 'never' | 'equal' | 'not-equal' | 'less' | 'less-equal' | 'greater' | 'greater-equal';
	/** What it does to the pixel where it draws, where something nearer hides it, and where `compare` fails (default `'keep'`). */
	readonly pass?: StencilOp;
	readonly depthFail?: StencilOp;
	readonly fail?: StencilOp;
	/** The bits that are compared, and those that are written (default 255: all). */
	readonly readMask?: number;
	readonly writeMask?: number;
	/** Draws no color, only its depth (unless `depthWrite: false`) and stencil: a mask. */
	readonly hidden?: boolean;
}

type Full = Required<StencilOptions>;
/** Each setting in use; a pipeline's label names its own, `<st3>`. */
const states: Full[] = [], keys = new Map<string, string>();
const stateOf = (label: string): Full | undefined => states[+(/<st(\d+)>/.exec(label)?.[1] ?? -1)];

const stencil: RenderEffect = {
	frame() {},
	draw(mat, caster) {
		if (!mat.stencil || caster) return null;
		const s: Full = { ref: 1, compare: 'always', pass: 'keep', depthFail: 'keep', fail: 'keep', readMask: 255, writeMask: 255, hidden: false, ...mat.stencil }, k = JSON.stringify(s);
		if (!keys.has(k)) keys.set(k, `<st${states.push(s) - 1}>`);
		return [keys.get(k)!, {}];
	},
};

type Any = Record<string, any>;
interface Backend {
	_stencil?: string;
	_gl?: WebGL2RenderingContext | null;
	_device?: Any;
	_pass?: { setStencilReference(ref: number): void } | null;
	bindPipeline(p: { readonly descriptor: PipelineDescriptor }): void;
	endPass(): void;
}
const patched = new WeakSet<object>();

/** Has `o.name` called with what `by` makes of its arguments. */
const patch = (o: Any, name: string, by: (...args: any[]) => any[]): void => {
	const was = o[name] as (...args: unknown[]) => unknown;
	o[name] = (...args: unknown[]) => was.apply(o, by(...args));
};

function webgl(b: Backend, gl: WebGL2RenderingContext): void {
	const g = gl as unknown as Record<string, number>, on = (bits: number): number => (bits & gl.DEPTH_BUFFER_BIT ? (gl.stencilMask(255), bits | gl.STENCIL_BUFFER_BIT) : bits);
	if (!patched.has(gl)) {
		patched.add(gl);
		patch(gl, 'texImage2D', (...a) => (a[2] === gl.DEPTH_COMPONENT32F ? [a[0], a[1], gl.DEPTH32F_STENCIL8, a[3], a[4], 0, gl.DEPTH_STENCIL, gl.FLOAT_32_UNSIGNED_INT_24_8_REV, null] : a));
		patch(gl, 'framebufferTexture2D', (t, a, ...rest) => [t, a === gl.DEPTH_ATTACHMENT ? gl.DEPTH_STENCIL_ATTACHMENT : a, ...rest]);
		patch(gl, 'clear', (bits) => [on(bits)]);
	}
	if (patched.has(b)) return;
	patched.add(b);
	const { bindPipeline, endPass } = b;
	let hid = false;
	const colors = (s?: Full): void => {
		if (hid !== !!s?.hidden) gl.colorMask(hid, hid, hid, hid), (hid = !hid);
	};
	const op = (o: StencilOp): number => g[o.replace('increment', 'incr').replace('decrement', 'decr').replace('-clamp', '').replace('-', '_').toUpperCase()]!;
	b.bindPipeline = (p) => {
		bindPipeline.call(b, p);
		const s = stateOf(p.descriptor.label);
		colors(s);
		if (!s) return gl.disable(gl.STENCIL_TEST);
		gl.enable(gl.STENCIL_TEST);
		gl.stencilFunc(g[{ less: 'LESS', 'less-equal': 'LEQUAL', greater: 'GREATER', 'greater-equal': 'GEQUAL', equal: 'EQUAL', 'not-equal': 'NOTEQUAL', always: 'ALWAYS', never: 'NEVER' }[s.compare]]!, s.ref, s.readMask);
		gl.stencilOp(op(s.fail), op(s.depthFail), op(s.pass));
		gl.stencilMask(s.writeMask);
	};
	b.endPass = () => {
		colors(), gl.disable(gl.STENCIL_TEST);
		endPass.call(b);
	};
}

function webgpu(b: Backend, device: Any): void {
	// Without the feature (a device of your own may lack it), 24 bits of depth.
	const format = (b._stencil = device['features']?.has('depth32float-stencil8') ? 'depth32float-stencil8' : 'depth24plus-stencil8');
	if (!patched.has(device)) {
		patched.add(device);
		/** Each view of a depth buffer, and the view of its depth that shaders read. */
		const depths = new WeakMap<object, unknown>(), { createTexture, createCommandEncoder } = device;
		device['createTexture'] = (d: Any) => {
			const deep = d['format'] === 'depth32float', t = createTexture.call(device, deep ? { ...d, format } : d) as Any;
			if (deep) {
				const view = t['createView'];
				t['createView'] = (v?: Any) => {
					const all = view.call(t, v);
					depths.set(all, view.call(t, { ...v, aspect: 'depth-only' }));
					return all;
				};
			}
			return t;
		};
		patch(device, 'createBindGroup', (d) => [{ ...d, entries: d.entries.map((e: Any) => ({ ...e, resource: depths.get(e['resource']) ?? e['resource'] })) }]);
		patch(device, 'createRenderPipeline', (d) => {
			if (!d.depthStencil) return [d];
			const s = stateOf(d.label ?? ''), side = s && { compare: s.compare, passOp: s.pass, depthFailOp: s.depthFail, failOp: s.fail };
			return [{
				...d,
				depthStencil: { ...d.depthStencil, format, ...(s ? { stencilFront: side, stencilBack: side, stencilReadMask: s.readMask, stencilWriteMask: s.writeMask } : {}) },
				...(s?.hidden ? { fragment: { ...d.fragment, targets: d.fragment.targets.map((t: Any) => ({ ...t, writeMask: 0 })) } } : {}),
			}];
		});
		device['createCommandEncoder'] = (d?: Any) => {
			const e = createCommandEncoder.call(device, d) as Any;
			patch(e, 'beginRenderPass', (p) => {
				const a = p.depthStencilAttachment;
				return [a ? { ...p, depthStencilAttachment: { ...a, stencilLoadOp: a.depthLoadOp, stencilStoreOp: a.depthStoreOp } } : p];
			});
			return e;
		};
	}
	if (patched.has(b)) return;
	patched.add(b);
	const { bindPipeline } = b;
	b.bindPipeline = (p) => {
		bindPipeline.call(b, p);
		const s = stateOf(p.descriptor.label);
		if (s) b._pass?.setStencilReference(s.ref);
	};
}

/**
 * Turns the stencil buffer on, for materials with `stencil`: shapes cut out of others, portals, outlines, windows that show
 * another scene. Call it before the renderer's `init()` (a WebGL 2 context made by you needs `stencil: true`).
 *
 * What is tested must be drawn after what writes: give meshes an `order`. Transparent materials aren't tested while
 * `useOIT()` is on, and your own raw shaders never are.
 */
export function useStencil(): void {
	if (effects.includes(stencil)) return;
	effects.push(stencil);
	GPU_COMPRESSION_FEATURES.push(['depth32float-stencil8', []]);
	setStencilSupport((backend) => {
		const b = backend as Backend;
		if (b._gl) webgl(b, b._gl), (b._stencil = 'webgl');
		else if (b._device) webgpu(b, b._device);
	});
}
